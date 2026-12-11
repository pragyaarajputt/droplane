import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { Ctx } from '../context.js';
import { isConditionFailed } from '../errors.js';
import { SK, pk } from '../keys.js';
import { shardOrder } from '../domain/shards.js';

/**
 * Sold-out fast path. Once every shard of a size is empty, this instance rejects new requests for
 * that size for a short while without touching DynamoDB. Without it, each late buyer would try every
 * shard and roll back a claim (about 11 writes) just to learn the size is gone. Returned stock
 * clears the marker, and it expires on its own so units freed by another instance are found again.
 */
const SOLD_OUT_TTL_MS = 1000;
const soldOutAt = new Map<string, number>();
const soldOutKey = (ctx: Ctx, dropId: string, size: string) => `${ctx.table}/${dropId}/${size}`;
export function knownSoldOut(ctx: Ctx, dropId: string, size: string) {
  const at = soldOutAt.get(soldOutKey(ctx, dropId, size));
  return at !== undefined && ctx.now() - at < SOLD_OUT_TTL_MS;
}
export const clearSoldOutCache = () => soldOutAt.clear();

/**
 * Takes one unit of a size. Starts at a random shard and walks the rest; each attempt is a
 * conditional decrement, so a shard at 0 rejects the write instead of going negative.
 * Returns the shard the unit came from, or null if every shard is empty (sold out).
 */
export async function takeUnit(ctx: Ctx, dropId: string, size: string, shardCount: number): Promise<number | null> {
  for (const shard of shardOrder(shardCount, ctx.random)) {
    try {
      await ctx.doc.send(
        new UpdateCommand({
          TableName: ctx.table,
          Key: { PK: pk(dropId), SK: SK.stock(size, shard) },
          UpdateExpression: 'SET remaining = remaining - :one',
          ConditionExpression: 'remaining > :zero',
          ExpressionAttributeValues: { ':one': 1, ':zero': 0 },
        }),
      );
      return shard;
    } catch (err) {
      if (!isConditionFailed(err)) throw err;
    }
  }
  soldOutAt.set(soldOutKey(ctx, dropId, size), ctx.now());
  return null;
}

/** Puts a unit back, e.g. when a hold expires unpaid. Capped at the shard's initial stock. */
export async function returnUnit(ctx: Ctx, dropId: string, size: string, shard: number) {
  soldOutAt.delete(soldOutKey(ctx, dropId, size));
  try {
    await ctx.doc.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: { PK: pk(dropId), SK: SK.stock(size, shard) },
        UpdateExpression: 'SET remaining = remaining + :one',
        ConditionExpression: 'remaining < initial',
        ExpressionAttributeValues: { ':one': 1 },
      }),
    );
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
  }
}
