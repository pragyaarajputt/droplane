import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { drawSize, sha256 } from '../src/domain/raffle.js';
import { HttpError } from '../src/errors.js';
import { getStats } from '../src/service/drops.js';
import { checkout, myStatus } from '../src/service/purchase.js';
import { draw, enter, fairness } from '../src/service/raffle.js';
import { sweepAll } from '../src/service/sweeper.js';
import { createDrop, dropInput, setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

const raffle = () => dropInput({ mode: 'raffle', sizes: [{ size: 'UK 8', stock: 3 }], closesAt: 1_800_000_000_000 + 60_000 });

describe('raffle drops', () => {
  it('runs a verifiable draw: winners hold a pair, the rest are waitlisted', async () => {
    const d = await createDrop(t.ctx, raffle());
    const users = Array.from({ length: 12 }, (_, i) => t.user(`U${i}`));
    await Promise.all(users.map((u) => enter(t.ctx, d.id, u, { size: 'UK 8' })));

    expect((await fairness(t.ctx, d.id)).drawn).toBe(false);
    await expect(draw(t.ctx, d.id)).rejects.toMatchObject({ code: 'entries_open' });
    t.advance(60_000);
    const f = await draw(t.ctx, d.id);
    if (!f.drawn) throw new Error('expected drawn');

    // anyone can recompute: the hash commits to the seed, and the ranking matches
    expect(sha256(f.seed)).toBe(d.seedHash);
    const size = f.sizes[0]!;
    expect(size.entrants).toHaveLength(12);
    expect(size.winners).toEqual(drawSize(f.seed, size.entrants, 3).winners);

    const statuses = await Promise.all(users.map((u) => myStatus(t.ctx, d.id, u)));
    expect(statuses.filter((s) => s.claim?.status === 'held')).toHaveLength(3);
    expect(statuses.filter((s) => s.entry?.result === 'waitlist')).toHaveLength(9);
    expect((await getStats(t.ctx, d.id)).totals.remaining).toBe(0);

    // a second draw does not draw again
    const again = await draw(t.ctx, d.id);
    expect(again.drawn && again.sizes[0]!.winners).toEqual(size.winners);
  });

  it('allows one entry per person', async () => {
    const d = await createDrop(t.ctx, dropInput({ mode: 'raffle', sizes: [{ size: 'UK 8', stock: 1 }, { size: 'UK 9', stock: 1 }] }));
    const u = t.user();
    await enter(t.ctx, d.id, u, { size: 'UK 8' });
    await enter(t.ctx, d.id, u, { size: 'UK 8' }); // same entry again is fine
    await expect(enter(t.ctx, d.id, u, { size: 'UK 9' })).rejects.toBeInstanceOf(HttpError);
    expect((await getStats(t.ctx, d.id)).counters.entries).toBe(1);
  });

  it('gives an unpaid winner\'s pair to the next person on the waitlist', async () => {
    const d = await createDrop(t.ctx, dropInput({ mode: 'raffle', sizes: [{ size: 'UK 8', stock: 1 }], closesAt: 1_800_000_000_000 + 60_000 }));
    const users = Array.from({ length: 4 }, (_, i) => t.user(`U${i}`));
    for (const u of users) await enter(t.ctx, d.id, u, { size: 'UK 8' });
    t.advance(60_000);
    const f = await draw(t.ctx, d.id);
    if (!f.drawn) throw new Error('expected drawn');
    const ranked = drawSize(f.seed, f.sizes[0]!.entrants, 1);
    const winner = users.find((u) => u.userId === ranked.winners[0])!;
    const next = users.find((u) => u.userId === ranked.waitlist[0])!;

    t.advance(61_000); // the winner never pays
    expect(await sweepAll(t.ctx)).toMatchObject({ expired: 1 });
    expect((await myStatus(t.ctx, d.id, winner)).claim?.status).toBe('expired');
    const promoted = await myStatus(t.ctx, d.id, next);
    expect(promoted.claim?.status).toBe('held');
    expect(promoted.entry?.result).toBe('promoted');
    expect((await checkout(t.ctx, d.id, next)).status).toBe('paid');
    const s = await getStats(t.ctx, d.id);
    expect(s.totals.remaining).toBe(0);
    expect(s.counters).toMatchObject({ promoted: 1, paid: 1, expired: 1 });
  });
});
