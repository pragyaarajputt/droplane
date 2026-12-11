import { DeleteCommand, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import type { Session } from '../auth.js';
import type { Ctx } from '../context.js';
import { HttpError, isConditionFailed } from '../errors.js';
import { SK, pk } from '../keys.js';
import { RAFFLE_ALGORITHM, drawSize } from '../domain/raffle.js';
import { bump, getDrop, getDropCached, phaseOf, putItem, queryAll } from './drops.js';
import { checkSize, heldFields, type Claim } from './purchase.js';
import { takeUnit } from './stock.js';

export const EnterInput = z.object({ size: z.string().min(1).max(10) });

/** One entry per user, written with a conditional put. Re-sending the same entry is harmless. */
export async function enter(ctx: Ctx, dropId: string, session: Session, raw: unknown) {
  const { size } = EnterInput.parse(raw);
  const drop = await getDropCached(ctx, dropId);
  if (drop.mode !== 'raffle') throw new HttpError(409, 'fcfs_only', 'This drop is first come, first served. Reserve a pair instead.');
  const phase = phaseOf(drop, ctx.now());
  if (phase === 'upcoming') throw new HttpError(425, 'not_open', 'Entries have not opened yet.');
  if (phase !== 'open') throw new HttpError(410, 'closed', 'Entries are closed.');
  checkSize(drop, size);

  const item = { PK: pk(dropId), SK: SK.entry(session.userId), userId: session.userId, name: session.name, size, at: ctx.now() };
  try {
    await putItem(ctx, item, 'attribute_not_exists(PK)');
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    const existing = await ctx.doc.send(new GetCommand({ TableName: ctx.table, Key: { PK: item.PK, SK: item.SK }, ConsistentRead: true }));
    if (existing.Item?.size === size) return { size, at: existing.Item.at as number, result: 'pending' };
    await bump(ctx, dropId, 'duplicate');
    throw new HttpError(409, 'already_entered', `You already entered for size ${existing.Item?.size}.`);
  }
  await bump(ctx, dropId, 'entries');
  return { size, at: item.at, result: 'pending' };
}

async function inBatches<T>(items: T[], size: number, fn: (t: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/**
 * Runs the draw once entries close. The status flip live -> drawing is conditional, so two admins
 * (or a retried scheduled job) cannot draw twice. Winners get a held claim for the checkout window;
 * everyone else joins the waitlist in ticket order.
 */
export async function draw(ctx: Ctx, dropId: string) {
  const drop = await getDrop(ctx, dropId);
  if (drop.mode !== 'raffle') throw new HttpError(409, 'fcfs_only', 'Only raffle drops have a draw.');
  if (ctx.now() < drop.closesAt) throw new HttpError(409, 'entries_open', 'Entries are still open.');
  if (drop.status === 'drawn') return fairness(ctx, dropId);
  try {
    await ctx.doc.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: { PK: pk(dropId), SK: SK.meta },
        UpdateExpression: 'SET #s = :drawing',
        ConditionExpression: '#s = :live',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':drawing': 'drawing', ':live': 'live' },
      }),
    );
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    throw new HttpError(409, 'draw_in_progress', 'The draw is already running.');
  }

  const seedItem = await ctx.doc.send(new GetCommand({ TableName: ctx.table, Key: { PK: pk(dropId), SK: SK.seed }, ConsistentRead: true }));
  const seed = seedItem.Item?.seed as string;
  const entries = await queryAll(ctx, dropId, 'ENTRY#');
  const expiresAt = ctx.now() + drop.checkoutWindowSec * 1000;

  for (const s of drop.sizes) {
    const mine = entries.filter((e) => e.size === s.size);
    const { winners, waitlist } = drawSize(seed, mine.map((e) => e.userId as string), s.stock);
    const byUser = new Map(mine.map((e) => [e.userId as string, e]));

    await inBatches(winners, 25, async (userId) => {
      const shard = await takeUnit(ctx, dropId, s.size, s.shards);
      if (shard === null) throw new Error(`stock for ${s.size} ran out during the draw`);
      const claim: Claim = { userId, name: byUser.get(userId)!.name, size: s.size, status: 'held', idemKey: 'raffle', via: 'raffle', shard, createdAt: ctx.now() };
      await putItem(ctx, { PK: pk(dropId), SK: SK.claim(userId), ...claim, ...heldFields(dropId, userId, expiresAt) });
      await putItem(ctx, { ...byUser.get(userId)!, result: 'won', rank: winners.indexOf(userId) + 1 });
    });
    await inBatches(
      waitlist.map((userId, i) => ({ userId, rank: winners.length + i + 1 })),
      25,
      async ({ userId, rank }) => {
        await putItem(ctx, { PK: pk(dropId), SK: SK.wait(s.size, rank), userId, name: byUser.get(userId)!.name, size: s.size, rank });
        await putItem(ctx, { ...byUser.get(userId)!, result: 'waitlist', rank });
      },
    );
  }

  await ctx.doc.send(
    new UpdateCommand({
      TableName: ctx.table,
      Key: { PK: pk(dropId), SK: SK.meta },
      UpdateExpression: 'SET #s = :drawn, seed = :seed, drawnAt = :now',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':drawn': 'drawn', ':seed': seed, ':now': ctx.now() },
    }),
  );
  return fairness(ctx, dropId);
}

/** Everything needed to re-run the draw independently. Entrants are listed sorted, so order leaks nothing. */
export async function fairness(ctx: Ctx, dropId: string) {
  const drop = await getDrop(ctx, dropId);
  if (drop.mode !== 'raffle') throw new HttpError(409, 'fcfs_only', 'Only raffle drops have a draw.');
  const base = { dropId, seedHash: drop.seedHash!, algorithm: RAFFLE_ALGORITHM };
  if (drop.status !== 'drawn') return { ...base, drawn: false as const };
  const entries = await queryAll(ctx, dropId, 'ENTRY#');
  return {
    ...base,
    drawn: true as const,
    seed: drop.seed!,
    drawnAt: drop.drawnAt!,
    sizes: drop.sizes.map((s) => {
      const mine = entries.filter((e) => e.size === s.size);
      return {
        size: s.size,
        stock: s.stock,
        entrants: mine.map((e) => e.userId as string).sort(),
        winners: mine.filter((e) => e.result === 'won').sort((a, b) => a.rank - b.rank).map((e) => e.userId as string),
      };
    }),
  };
}

/** Pops the next person off a size's waitlist and gives them the unit that just came free. */
export async function promoteNext(ctx: Ctx, dropId: string, size: string, shard: number, checkoutWindowSec: number): Promise<string | null> {
  for (;;) {
    const [next] = await queryAll(ctx, dropId, `WAIT#${size}#`);
    if (!next) return null;
    try {
      // Marking the slot with a condition means only one sweeper can win this waitlist slot.
      await ctx.doc.send(
        new UpdateCommand({
          TableName: ctx.table,
          Key: { PK: next.PK, SK: next.SK },
          UpdateExpression: 'SET popped = :t',
          ConditionExpression: 'attribute_not_exists(popped)',
          ExpressionAttributeValues: { ':t': true },
        }),
      );
    } catch (err) {
      if (!isConditionFailed(err)) throw err;
      continue;
    }
    await ctx.doc.send(new DeleteCommand({ TableName: ctx.table, Key: { PK: next.PK, SK: next.SK } }));
    const expiresAt = ctx.now() + checkoutWindowSec * 1000;
    const claim: Claim = { userId: next.userId, name: next.name, size, status: 'held', idemKey: 'raffle', via: 'raffle', shard, createdAt: ctx.now() };
    await ctx.doc.send(new PutCommand({ TableName: ctx.table, Item: { PK: pk(dropId), SK: SK.claim(next.userId), ...claim, ...heldFields(dropId, next.userId, expiresAt) } }));
    await ctx.doc.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: { PK: pk(dropId), SK: SK.entry(next.userId) },
        UpdateExpression: 'SET #r = :p',
        ExpressionAttributeNames: { '#r': 'result' },
        ExpressionAttributeValues: { ':p': 'promoted' },
      }),
    );
    await bump(ctx, dropId, 'promoted');
    return next.userId as string;
  }
}
