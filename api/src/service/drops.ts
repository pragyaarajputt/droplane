import { BatchWriteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { notFound } from '../errors.js';
import { LIST_PK, SK, listSk, pk } from '../keys.js';
import { newSeed, sha256 } from '../domain/raffle.js';
import { COUNTER_SHARDS, pickCounterShard, splitStock } from '../domain/shards.js';

export const DropInput = z
  .object({
    name: z.string().trim().min(2).max(60),
    tagline: z.string().trim().max(140).default(''),
    colorway: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ff5a1f'),
    priceInr: z.number().int().positive().max(1_000_000),
    mode: z.enum(['fcfs', 'raffle']),
    sizes: z
      .array(z.object({ size: z.string().regex(/^[A-Za-z0-9 .]{1,10}$/), stock: z.number().int().min(0).max(100_000) }))
      .min(1)
      .max(20)
      .refine((s) => new Set(s.map((x) => x.size)).size === s.length, 'sizes must be unique'),
    opensAt: z.number().int().positive(),
    closesAt: z.number().int().positive(),
    checkoutWindowSec: z.number().int().min(30).max(3600).default(600),
    maxShards: z.number().int().min(1).max(50).default(8),
  })
  .refine((d) => d.closesAt > d.opensAt, 'closesAt must be after opensAt');
export type DropInput = z.input<typeof DropInput>;

export interface Drop {
  id: string;
  name: string;
  tagline: string;
  colorway: string;
  priceInr: number;
  mode: 'fcfs' | 'raffle';
  sizes: { size: string; stock: number; shards: number }[];
  opensAt: number;
  closesAt: number;
  checkoutWindowSec: number;
  status: 'live' | 'drawing' | 'drawn';
  seedHash?: string;
  seed?: string;
  drawnAt?: number;
  createdAt: number;
}

export type Phase = 'upcoming' | 'open' | 'closed' | 'drawn';
export function phaseOf(drop: Drop, now: number): Phase {
  if (drop.status === 'drawn') return 'drawn';
  if (now < drop.opensAt) return 'upcoming';
  if (now < drop.closesAt) return 'open';
  return 'closed';
}

export const COUNTERS = ['entries', 'reserved', 'paid', 'soldOut', 'duplicate', 'expired', 'promoted'] as const;
export type CounterName = (typeof COUNTERS)[number];

export async function createDrop(ctx: Ctx, raw: unknown): Promise<Drop> {
  const input = DropInput.parse(raw);
  const id = randomUUID().slice(0, 8);
  const seed = input.mode === 'raffle' ? newSeed() : undefined;
  const drop: Drop = {
    id,
    name: input.name,
    tagline: input.tagline,
    colorway: input.colorway,
    priceInr: input.priceInr,
    mode: input.mode,
    sizes: input.sizes.map((s) => ({ ...s, shards: splitStock(s.stock, input.maxShards).length })),
    opensAt: input.opensAt,
    closesAt: input.closesAt,
    checkoutWindowSec: input.checkoutWindowSec,
    status: 'live',
    seedHash: seed ? sha256(seed) : undefined,
    createdAt: ctx.now(),
  };

  const items: Record<string, unknown>[] = [
    { PK: pk(id), SK: SK.meta, ...drop },
    { PK: LIST_PK, SK: listSk(drop.opensAt, id), dropId: id },
  ];
  if (seed) items.push({ PK: pk(id), SK: SK.seed, seed });
  for (const s of input.sizes) {
    splitStock(s.stock, input.maxShards).forEach((remaining, shard) =>
      items.push({ PK: pk(id), SK: SK.stock(s.size, shard), size: s.size, shard, initial: remaining, remaining }),
    );
  }
  for (const name of COUNTERS) {
    for (let shard = 0; shard < COUNTER_SHARDS; shard++) items.push({ PK: pk(id), SK: SK.counter(name, shard), name, n: 0 });
  }
  await batchPut(ctx, items);
  return drop;
}

async function batchPut(ctx: Ctx, items: Record<string, unknown>[]) {
  for (let i = 0; i < items.length; i += 25) {
    let pending = { [ctx.table]: items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } })) };
    for (let attempt = 0; Object.keys(pending).length && attempt < 8; attempt++) {
      const res = await ctx.doc.send(new BatchWriteCommand({ RequestItems: pending }));
      const left = res.UnprocessedItems?.[ctx.table];
      if (!left?.length) break;
      pending = { [ctx.table]: left as typeof pending[string] };
      await new Promise((r) => setTimeout(r, 2 ** attempt * 20));
    }
  }
}

export async function getDrop(ctx: Ctx, dropId: string): Promise<Drop> {
  const res = await ctx.doc.send(new GetCommand({ TableName: ctx.table, Key: { PK: pk(dropId), SK: SK.meta }, ConsistentRead: true }));
  if (!res.Item) throw notFound('No such drop.');
  const { PK: _pk, SK: _sk, ...drop } = res.Item;
  return drop as Drop;
}

/**
 * When a drop opens, thousands of requests per second read the same META item. Its fields used on
 * the hot path (window, sizes, mode) never change after creation, so each Lambda instance keeps a
 * copy for one second instead of re-reading DynamoDB on every request.
 */
const cache = new Map<string, { drop: Drop; at: number }>();
export async function getDropCached(ctx: Ctx, dropId: string, ttlMs = 1000): Promise<Drop> {
  const key = `${ctx.table}/${dropId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.drop;
  const drop = await getDrop(ctx, dropId);
  cache.set(key, { drop, at: Date.now() });
  return drop;
}
export const clearDropCache = () => cache.clear();

export async function listDrops(ctx: Ctx): Promise<Drop[]> {
  const res = await ctx.doc.send(new QueryCommand({ TableName: ctx.table, KeyConditionExpression: 'PK = :p', ExpressionAttributeValues: { ':p': LIST_PK } }));
  const ids = (res.Items ?? []).map((i) => i.dropId as string);
  return Promise.all(ids.map((id) => getDropCached(ctx, id)));
}

export async function queryAll(ctx: Ctx, dropId: string, prefix: string) {
  const items: Record<string, any>[] = [];
  let ExclusiveStartKey: Record<string, any> | undefined;
  do {
    const res = await ctx.doc.send(
      new QueryCommand({
        TableName: ctx.table,
        KeyConditionExpression: 'PK = :p AND begins_with(SK, :s)',
        ExpressionAttributeValues: { ':p': pk(dropId), ':s': prefix },
        ConsistentRead: true,
        ExclusiveStartKey,
      }),
    );
    items.push(...(res.Items ?? []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

export async function bump(ctx: Ctx, dropId: string, name: CounterName, by = 1) {
  await ctx.doc.send(
    new UpdateCommand({
      TableName: ctx.table,
      Key: { PK: pk(dropId), SK: SK.counter(name, pickCounterShard(ctx.random)) },
      UpdateExpression: 'ADD n :by',
      ExpressionAttributeValues: { ':by': by },
    }),
  );
}

export interface Stats {
  at: number;
  phase: Phase;
  sizes: { size: string; initial: number; remaining: number; shards: number[] }[];
  totals: { initial: number; remaining: number; sold: number };
  counters: Record<CounterName, number>;
}

export async function getStats(ctx: Ctx, dropId: string): Promise<Stats> {
  const drop = await getDropCached(ctx, dropId);
  const [stock, counters] = await Promise.all([queryAll(ctx, dropId, 'STOCK#'), queryAll(ctx, dropId, 'COUNTER#')]);
  const sizes = drop.sizes.map(({ size }) => {
    const shards = stock.filter((s) => s.size === size).sort((a, b) => a.shard - b.shard);
    return {
      size,
      initial: shards.reduce((t, s) => t + s.initial, 0),
      remaining: shards.reduce((t, s) => t + s.remaining, 0),
      shards: shards.map((s) => s.remaining as number),
    };
  });
  const c = Object.fromEntries(COUNTERS.map((n) => [n, 0])) as Record<CounterName, number>;
  for (const item of counters) c[item.name as CounterName] += item.n as number;
  const initial = sizes.reduce((t, s) => t + s.initial, 0);
  const remaining = sizes.reduce((t, s) => t + s.remaining, 0);
  return { at: ctx.now(), phase: phaseOf(drop, ctx.now()), sizes, totals: { initial, remaining, sold: initial - remaining }, counters: c };
}

export async function putItem(ctx: Ctx, Item: Record<string, unknown>, ConditionExpression?: string, names?: Record<string, string>, values?: Record<string, unknown>) {
  await ctx.doc.send(new PutCommand({ TableName: ctx.table, Item, ConditionExpression, ExpressionAttributeNames: names, ExpressionAttributeValues: values }));
}
