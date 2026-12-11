import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { Ctx } from '../context.js';
import { isConditionFailed } from '../errors.js';
import { HOLDS_INDEX, SK, holdsPk, pk } from '../keys.js';
import { bump, listDrops, type Drop } from './drops.js';
import { promoteNext } from './raffle.js';
import { returnUnit } from './stock.js';

/**
 * Expires unpaid holds. Reads only the sparse "holds" index, so the cost tracks live holds, not
 * total claims. The flip held -> expired is conditional: if the buyer paid a moment earlier, or
 * another sweeper got there first, the write fails and the unit is not released twice.
 */
export async function sweepDrop(ctx: Ctx, drop: Drop) {
  const now = ctx.now();
  const res = await ctx.doc.send(
    new QueryCommand({
      TableName: ctx.table,
      IndexName: HOLDS_INDEX,
      KeyConditionExpression: 'gsi1pk = :p AND gsi1sk < :now',
      ExpressionAttributeValues: { ':p': holdsPk(drop.id), ':now': String(now).padStart(15, '0') },
    }),
  );
  let expired = 0;
  for (const hold of res.Items ?? []) {
    try {
      await ctx.doc.send(
        new UpdateCommand({
          TableName: ctx.table,
          Key: { PK: pk(drop.id), SK: SK.claim(hold.userId) },
          UpdateExpression: 'SET #s = :expired REMOVE gsi1pk, gsi1sk',
          ConditionExpression: '#s = :held AND expiresAt <= :now',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':expired': 'expired', ':held': 'held', ':now': now },
        }),
      );
    } catch (err) {
      if (!isConditionFailed(err)) throw err;
      continue;
    }
    expired++;
    await bump(ctx, drop.id, 'expired');
    const size = drop.sizes.find((s) => s.size === hold.size);
    if (!size) continue;
    const promoted = drop.mode === 'raffle' ? await promoteNext(ctx, drop.id, hold.size, hold.shard, drop.checkoutWindowSec) : null;
    if (!promoted) await returnUnit(ctx, drop.id, hold.size, hold.shard);
  }
  return expired;
}

export async function sweepAll(ctx: Ctx) {
  const drops = await listDrops(ctx);
  let expired = 0;
  for (const d of drops) if (ctx.now() >= d.opensAt) expired += await sweepDrop(ctx, d);
  return { drops: drops.length, expired };
}
