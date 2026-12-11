import { describe, expect, it } from 'vitest';
import { drawSize, rankEntrants, sha256, ticket } from '../src/domain/raffle.js';
import { shardOrder, splitStock } from '../src/domain/shards.js';

describe('splitStock', () => {
  it('splits evenly and keeps the total', () => {
    expect(splitStock(10, 4)).toEqual([3, 3, 2, 2]);
    expect(splitStock(1000, 8).reduce((a, b) => a + b, 0)).toBe(1000);
  });
  it('never makes more shards than units, and keeps one shard for zero stock', () => {
    expect(splitStock(3, 8)).toEqual([1, 1, 1]);
    expect(splitStock(0, 8)).toEqual([0]);
  });
  it('rejects bad input', () => {
    expect(() => splitStock(-1, 4)).toThrow();
    expect(() => splitStock(1.5, 4)).toThrow();
  });
});

describe('shardOrder', () => {
  it('visits every shard exactly once from a random start', () => {
    expect(shardOrder(5, () => 0.5)).toEqual([2, 3, 4, 0, 1]);
    expect(shardOrder(5, () => 0.999999)).toEqual([4, 0, 1, 2, 3]);
    expect([...shardOrder(7, Math.random)].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('raffle', () => {
  const users = Array.from({ length: 50 }, (_, i) => `user-${i}`);

  it('is deterministic for a seed and independent of entry order', () => {
    const a = rankEntrants('seed-1', users);
    const b = rankEntrants('seed-1', [...users].reverse());
    expect(a).toEqual(b);
    expect(rankEntrants('seed-2', users)).not.toEqual(a);
  });

  it('picks exactly N winners and puts everyone else on the waitlist', () => {
    const { winners, waitlist } = drawSize('s', users, 7);
    expect(winners).toHaveLength(7);
    expect(waitlist).toHaveLength(43);
    expect(new Set([...winners, ...waitlist]).size).toBe(50);
  });

  it('handles more stock than entrants', () => {
    expect(drawSize('s', ['a', 'b'], 10)).toEqual({ winners: expect.arrayContaining(['a', 'b']), waitlist: [] });
  });

  it('commit matches reveal', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(ticket('abc', 'u')).toBe(sha256('abc:u'));
  });

  it('gives every entrant a roughly equal chance (no position bias)', () => {
    const wins = new Map(users.map((u) => [u, 0]));
    for (let i = 0; i < 2000; i++) for (const w of drawSize(`seed-${i}`, users, 5).winners) wins.set(w, wins.get(w)! + 1);
    // expected 2000 * 5/50 = 200 wins each
    for (const n of wins.values()) {
      expect(n).toBeGreaterThan(140);
      expect(n).toBeLessThan(260);
    }
  });
});
