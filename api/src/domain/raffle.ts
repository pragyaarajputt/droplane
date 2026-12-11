import { createHash, randomBytes } from 'node:crypto';

/**
 * Commit-reveal raffle.
 * 1. When a drop is created the server picks a random seed and publishes only sha256(seed).
 * 2. Entries close. Nobody, including the operator, can change the seed without breaking the hash.
 * 3. The draw reveals the seed. Each entrant's ticket is sha256(seed + ":" + userId); lowest tickets win.
 * Anyone can recompute the ranking from the published seed and entrant list (the web app does it in-browser).
 */
export const RAFFLE_ALGORITHM = 'ticket = sha256(seed + ":" + userId) as hex; sort ascending per size; first N win (N = stock), the rest form the waitlist in that order';

export const newSeed = () => randomBytes(32).toString('hex');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const ticket = (seed: string, userId: string) => sha256(`${seed}:${userId}`);

export function rankEntrants(seed: string, userIds: string[]): string[] {
  return userIds
    .map((u) => ({ u, t: ticket(seed, u) }))
    .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
    .map((x) => x.u);
}

export function drawSize(seed: string, userIds: string[], stock: number) {
  const ranked = rankEntrants(seed, userIds);
  return { winners: ranked.slice(0, stock), waitlist: ranked.slice(stock) };
}
