/**
 * Single-table design. Every item for a drop lives under one partition key, so one Query
 * reads a drop's stock or counters. Hot write items (stock, counters) are split into shards
 * so concurrent buyers spread across several items instead of fighting over one.
 *
 *   PK            SK                         what
 *   DROPS         DROP#<opensAt>#<id>        listing index (sorted by open time)
 *   DROP#<id>     META                       drop details, status, seedHash (+ seed after the draw)
 *   DROP#<id>     SEED                       secret raffle seed (never returned before the draw)
 *   DROP#<id>     STOCK#<size>#<shard>       remaining units in one stock shard
 *   DROP#<id>     COUNTER#<name>#<shard>     sharded counters for the live dashboard
 *   DROP#<id>     ENTRY#<userId>             one raffle entry per user
 *   DROP#<id>     CLAIM#<userId>             one purchase claim per user (pending/held/paid/expired)
 *   DROP#<id>     WAIT#<size>#<rank>         raffle waitlist, popped when a winner's hold expires
 *
 * Sparse GSI "holds": only claims in status `held` carry gsi1pk/gsi1sk, so the sweeper
 * queries exactly the holds that may have expired and nothing else.
 */
export const LIST_PK = 'DROPS';
export const pk = (dropId: string) => `DROP#${dropId}`;
export const listSk = (opensAt: number, dropId: string) => `DROP#${String(opensAt).padStart(15, '0')}#${dropId}`;
export const SK = {
  meta: 'META',
  seed: 'SEED',
  stock: (size: string, shard: number) => `STOCK#${size}#${String(shard).padStart(2, '0')}`,
  counter: (name: string, shard: number) => `COUNTER#${name}#${String(shard).padStart(2, '0')}`,
  entry: (userId: string) => `ENTRY#${userId}`,
  claim: (userId: string) => `CLAIM#${userId}`,
  wait: (size: string, rank: number) => `WAIT#${size}#${String(rank).padStart(9, '0')}`,
};
export const holdsPk = (dropId: string) => `HOLD#${dropId}`;
export const holdsSk = (expiresAt: number, userId: string) => `${String(expiresAt).padStart(15, '0')}#${userId}`;
export const HOLDS_INDEX = 'holds';
