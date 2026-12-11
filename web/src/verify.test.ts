import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyDraw } from './verify';

// Mirrors the server's draw (api/src/domain/raffle.ts) independently, using Node's crypto.
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const serverWinners = (seed: string, users: string[], n: number) =>
  [...users].sort((a, b) => (sha(`${seed}:${a}`) < sha(`${seed}:${b}`) ? -1 : 1)).slice(0, n);

describe('verifyDraw (runs in the browser with Web Crypto)', () => {
  const seed = 'a'.repeat(64);
  const entrants = Array.from({ length: 30 }, (_, i) => `user-${i}`).sort();
  const honest = { seed, seedHash: sha(seed), sizes: [{ size: 'UK 8', stock: 4, entrants, winners: serverWinners(seed, entrants, 4) }] };

  it('agrees with the server for an honest draw', async () => {
    const r = await verifyDraw(honest);
    expect(r.allMatch).toBe(true);
  });

  it('catches a swapped seed', async () => {
    const r = await verifyDraw({ ...honest, seedHash: sha('another seed') });
    expect(r.seedMatches).toBe(false);
    expect(r.allMatch).toBe(false);
  });

  it('catches a hand-picked winner', async () => {
    const loser = entrants.find((u) => !honest.sizes[0]!.winners.includes(u))!;
    const rigged = { ...honest, sizes: [{ ...honest.sizes[0]!, winners: [loser, ...honest.sizes[0]!.winners.slice(1)] }] };
    expect((await verifyDraw(rigged)).allMatch).toBe(false);
  });
});
