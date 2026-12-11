/**
 * DynamoDB caps a single item at roughly 1,000 writes/second. One "stock" item per size would
 * become the bottleneck the moment a drop opens, so each size's stock is split across shards.
 * Each buyer starts at a random shard and walks the rest, so load spreads evenly and the last
 * units are still found. Every decrement is conditional (remaining > 0), so shards can never go
 * negative and the total can never oversell.
 */
export function splitStock(total: number, maxShards: number): number[] {
  if (!Number.isInteger(total) || total < 0) throw new Error('stock must be a non-negative integer');
  const n = Math.max(1, Math.min(maxShards, total));
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => base + (i < total % n ? 1 : 0));
}

/** All shard indexes, rotated to start at a random one. */
export function shardOrder(count: number, random: () => number): number[] {
  const start = Math.floor(random() * count) % count;
  return Array.from({ length: count }, (_, i) => (start + i) % count);
}

export const COUNTER_SHARDS = 10;
export const pickCounterShard = (random: () => number) => Math.floor(random() * COUNTER_SHARDS) % COUNTER_SHARDS;
