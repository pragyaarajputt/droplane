import { DeleteCommand, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Session } from '../auth.js';
import type { Ctx } from '../context.js';
import { HttpError, badRequest, isConditionFailed } from '../errors.js';
import { SK, holdsPk, holdsSk, pk } from '../keys.js';
import { bump, getDropCached, phaseOf, type Drop } from './drops.js';
import { knownSoldOut, takeUnit } from './stock.js';

export type ClaimStatus = 'pending' | 'held' | 'paid' | 'expired';
export interface Claim {
  userId: string;
  name: string;
  size: string;
  status: ClaimStatus;
  idemKey: string;
  via: 'fcfs' | 'raffle';
  shard?: number;
  expiresAt?: number;
  orderId?: string;
  paidAt?: number;
  createdAt: number;
}

export const ReserveInput = z.object({
  size: z.string().min(1).max(10),
  idempotencyKey: z.string().min(8).max(64),
});

export function claimView(c: Claim) {
  return { status: c.status, size: c.size, via: c.via, expiresAt: c.expiresAt, orderId: c.orderId, paidAt: c.paidAt };
}

export function checkSize(drop: Drop, size: string) {
  const s = drop.sizes.find((x) => x.size === size);
  if (!s) throw badRequest(`Size ${size} is not part of this drop.`);
  return s;
}

/** Fields that put a claim in the "held" state and into the sparse holds index the sweeper scans. */
export function heldFields(dropId: string, userId: string, expiresAt: number) {
  return { status: 'held' as const, expiresAt, gsi1pk: holdsPk(dropId), gsi1sk: holdsSk(expiresAt, userId) };
}

async function getClaim(ctx: Ctx, dropId: string, userId: string): Promise<Claim | undefined> {
  const res = await ctx.doc.send(new GetCommand({ TableName: ctx.table, Key: { PK: pk(dropId), SK: SK.claim(userId) }, ConsistentRead: true }));
  return res.Item as Claim | undefined;
}

/**
 * First-come-first-served reservation. Three steps, no transactions:
 *  1. Claim: one conditional put per user. This is "one per customer" and makes retries idempotent.
 *  2. Take a unit from a stock shard with a conditional decrement (cannot oversell).
 *  3. Mark the claim held for the checkout window. If step 2 finds nothing, step 1 is undone.
 * Transactions were avoided on purpose: on a hot stock item they fail with conflicts under load,
 * while independent conditional writes keep working.
 */
export async function reserve(ctx: Ctx, dropId: string, session: Session, raw: unknown) {
  const { size, idempotencyKey } = ReserveInput.parse(raw);
  const drop = await getDropCached(ctx, dropId);
  if (drop.mode !== 'fcfs') throw new HttpError(409, 'raffle_only', 'This drop is a raffle. Enter the draw instead.');
  const phase = phaseOf(drop, ctx.now());
  if (phase === 'upcoming') throw new HttpError(425, 'not_open', 'This drop has not opened yet.');
  if (phase !== 'open') throw new HttpError(410, 'closed', 'This drop has closed.');
  const sizeInfo = checkSize(drop, size);
  if (knownSoldOut(ctx, dropId, size)) {
    // One read, no writes. A retry of a request that already got a pair must still get that pair back.
    const existing = await getClaim(ctx, dropId, session.userId);
    if (existing && existing.idemKey === idempotencyKey) return claimView(existing);
    if (existing && existing.status !== 'expired') throw new HttpError(409, 'one_per_customer', 'You already have a reservation for this drop.');
    // Counted by sampling (1 in 10, weighted by 10) so the fast path stays write-free on average.
    if (ctx.random() < 0.1) await bump(ctx, dropId, 'soldOut', 10);
    throw new HttpError(410, 'sold_out', `Size ${size} is sold out.`);
  }

  const key = { PK: pk(dropId), SK: SK.claim(session.userId) };
  const claim: Claim = { userId: session.userId, name: session.name, size, status: 'pending', idemKey: idempotencyKey, via: 'fcfs', createdAt: ctx.now() };
  try {
    await ctx.doc.send(
      new PutCommand({
        TableName: ctx.table,
        Item: { ...key, ...claim },
        // A user whose earlier hold lapsed may try again; anyone with a live claim may not.
        ConditionExpression: 'attribute_not_exists(PK) OR #s = :expired',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':expired': 'expired' },
      }),
    );
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    const existing = await getClaim(ctx, dropId, session.userId);
    if (existing && existing.idemKey === idempotencyKey) return claimView(existing); // same request retried
    await bump(ctx, dropId, 'duplicate');
    throw new HttpError(409, 'one_per_customer', 'You already have a reservation for this drop.');
  }

  const shard = await takeUnit(ctx, dropId, size, sizeInfo.shards);
  if (shard === null) {
    await ctx.doc
      .send(
        new DeleteCommand({
          TableName: ctx.table,
          Key: key,
          ConditionExpression: 'idemKey = :k AND #s = :pending',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':k': idempotencyKey, ':pending': 'pending' },
        }),
      )
      .catch((err) => {
        if (!isConditionFailed(err)) throw err;
      });
    await bump(ctx, dropId, 'soldOut');
    throw new HttpError(410, 'sold_out', `Size ${size} is sold out.`);
  }

  const expiresAt = ctx.now() + drop.checkoutWindowSec * 1000;
  const held = heldFields(dropId, session.userId, expiresAt);
  await ctx.doc.send(
    new UpdateCommand({
      TableName: ctx.table,
      Key: key,
      UpdateExpression: 'SET #s = :held, #sh = :shard, expiresAt = :exp, gsi1pk = :g1, gsi1sk = :g2',
      ConditionExpression: 'idemKey = :k',
      ExpressionAttributeNames: { '#s': 'status', '#sh': 'shard' },
      ExpressionAttributeValues: { ':held': 'held', ':shard': shard, ':exp': expiresAt, ':g1': held.gsi1pk, ':g2': held.gsi1sk, ':k': idempotencyKey },
    }),
  );
  await bump(ctx, dropId, 'reserved');
  return claimView({ ...claim, status: 'held', shard, expiresAt });
}

/** Pays for a held unit (payment is simulated). Idempotent: paying twice returns the same order. */
export async function checkout(ctx: Ctx, dropId: string, session: Session) {
  const orderId = `DL-${randomBytes(5).toString('hex').toUpperCase()}`;
  const now = ctx.now();
  try {
    const res = await ctx.doc.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: { PK: pk(dropId), SK: SK.claim(session.userId) },
        UpdateExpression: 'SET #s = :paid, orderId = :o, paidAt = :now REMOVE gsi1pk, gsi1sk',
        ConditionExpression: '#s = :held AND expiresAt > :now',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':paid': 'paid', ':held': 'held', ':o': orderId, ':now': now },
        ReturnValues: 'ALL_NEW',
      }),
    );
    await bump(ctx, dropId, 'paid');
    return claimView(res.Attributes as Claim);
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    const existing = await getClaim(ctx, dropId, session.userId);
    if (!existing) throw new HttpError(404, 'no_reservation', 'You have no reservation for this drop.');
    if (existing.status === 'paid') return claimView(existing);
    if (existing.status === 'pending') throw new HttpError(409, 'in_progress', 'Your reservation is still being processed.');
    throw new HttpError(410, 'hold_expired', 'Your checkout window ran out and the pair went back on sale.');
  }
}

export async function myStatus(ctx: Ctx, dropId: string, session: Session) {
  const [claimRes, entryRes] = await Promise.all([
    getClaim(ctx, dropId, session.userId),
    ctx.doc.send(new GetCommand({ TableName: ctx.table, Key: { PK: pk(dropId), SK: SK.entry(session.userId) }, ConsistentRead: true })),
  ]);
  const e = entryRes.Item;
  return {
    claim: claimRes ? claimView(claimRes) : null,
    entry: e ? { size: e.size as string, at: e.at as number, result: (e.result as string | undefined) ?? 'pending', rank: e.rank as number | undefined } : null,
  };
}
