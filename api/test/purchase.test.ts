import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import { getStats } from '../src/service/drops.js';
import { checkout, myStatus, reserve } from '../src/service/purchase.js';
import { sweepAll } from '../src/service/sweeper.js';
import { createDrop, dropInput, setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    if (e instanceof HttpError) return e.code;
    throw e;
  }
};

describe('first-come reservations', () => {
  it('reserves, then checks out once', async () => {
    const d = await createDrop(t.ctx, dropInput());
    const u = t.user();
    const held = await reserve(t.ctx, d.id, u, { size: 'UK 7', idempotencyKey: 'key-00001' });
    expect(held.status).toBe('held');
    expect(held.expiresAt).toBe(t.ctx.now() + 60_000);
    const paid = await checkout(t.ctx, d.id, u);
    expect(paid.status).toBe('paid');
    expect(paid.orderId).toMatch(/^DL-/);
    // paying again returns the same order instead of charging twice
    expect((await checkout(t.ctx, d.id, u)).orderId).toBe(paid.orderId);
    const s = await getStats(t.ctx, d.id);
    expect(s.sizes.find((x) => x.size === 'UK 7')!.remaining).toBe(4);
    expect(s.counters.paid).toBe(1);
  });

  it('treats a retried request (same idempotency key) as the same reservation', async () => {
    const d = await createDrop(t.ctx, dropInput());
    const u = t.user();
    const a = await reserve(t.ctx, d.id, u, { size: 'UK 8', idempotencyKey: 'key-00001' });
    const b = await reserve(t.ctx, d.id, u, { size: 'UK 8', idempotencyKey: 'key-00001' });
    expect(b).toEqual(a);
    expect((await getStats(t.ctx, d.id)).totals.sold).toBe(1);
  });

  it('allows one pair per customer', async () => {
    const d = await createDrop(t.ctx, dropInput());
    const u = t.user();
    await reserve(t.ctx, d.id, u, { size: 'UK 8', idempotencyKey: 'key-00001' });
    expect(await code(reserve(t.ctx, d.id, u, { size: 'UK 7', idempotencyKey: 'key-00002' }))).toBe('one_per_customer');
  });

  it('rejects before open, after close, and unknown sizes', async () => {
    const d = await createDrop(t.ctx, dropInput({ opensAt: t.ctx.now() + 10_000 }));
    expect(await code(reserve(t.ctx, d.id, t.user(), { size: 'UK 7', idempotencyKey: 'key-00001' }))).toBe('not_open');
    t.advance(10_000);
    expect(await code(reserve(t.ctx, d.id, t.user(), { size: 'UK 99', idempotencyKey: 'key-00001' }))).toBe('bad_request');
    t.advance(3_600_000);
    expect(await code(reserve(t.ctx, d.id, t.user(), { size: 'UK 7', idempotencyKey: 'key-00001' }))).toBe('closed');
  });

  it('returns sold_out and frees the claim so the buyer can try another size', async () => {
    const d = await createDrop(t.ctx, dropInput({ sizes: [{ size: 'UK 7', stock: 1 }, { size: 'UK 8', stock: 1 }] }));
    await reserve(t.ctx, d.id, t.user('A'), { size: 'UK 7', idempotencyKey: 'key-00001' });
    const b = t.user('B');
    expect(await code(reserve(t.ctx, d.id, b, { size: 'UK 7', idempotencyKey: 'key-00002' }))).toBe('sold_out');
    expect((await reserve(t.ctx, d.id, b, { size: 'UK 8', idempotencyKey: 'key-00003' })).status).toBe('held');
  });

  it('never oversells under heavy concurrency', async () => {
    const d = await createDrop(t.ctx, dropInput({ sizes: [{ size: 'UK 9', stock: 40 }], maxShards: 8 }));
    const buyers = Array.from({ length: 400 }, (_, i) => t.user(`B${i}`));
    const results = await Promise.all(buyers.map((u, i) => code(reserve(t.ctx, d.id, u, { size: 'UK 9', idempotencyKey: `key-${i}-xxxx` }))));
    expect(results.filter((r) => r === 'ok')).toHaveLength(40);
    expect(results.filter((r) => r === 'sold_out')).toHaveLength(360);
    const s = await getStats(t.ctx, d.id);
    expect(s.totals.remaining).toBe(0);
    expect(s.sizes[0]!.shards.every((n) => n === 0)).toBe(true);
  }, 30_000);

  it('expires an unpaid hold, puts the pair back, and lets someone else buy it', async () => {
    const d = await createDrop(t.ctx, dropInput({ sizes: [{ size: 'UK 7', stock: 1 }] }));
    const a = t.user('A');
    await reserve(t.ctx, d.id, a, { size: 'UK 7', idempotencyKey: 'key-00001' });
    expect(await sweepAll(t.ctx)).toMatchObject({ expired: 0 });
    t.advance(61_000);
    expect(await code(checkout(t.ctx, d.id, a))).toBe('hold_expired');
    expect(await sweepAll(t.ctx)).toMatchObject({ expired: 1 });
    expect((await getStats(t.ctx, d.id)).totals.remaining).toBe(1);
    expect((await myStatus(t.ctx, d.id, a)).claim?.status).toBe('expired');
    // sweeping again must not release the same unit twice
    await sweepAll(t.ctx);
    expect((await getStats(t.ctx, d.id)).totals.remaining).toBe(1);
    expect((await reserve(t.ctx, d.id, t.user('B'), { size: 'UK 7', idempotencyKey: 'key-00002' })).status).toBe('held');
  });

  it('answers sold-out requests from memory, then finds stock again once a unit comes back', async () => {
    const d = await createDrop(t.ctx, dropInput({ sizes: [{ size: 'UK 7', stock: 1 }] }));
    const a = t.user('A');
    await reserve(t.ctx, d.id, a, { size: 'UK 7', idempotencyKey: 'key-00001' });
    expect(await code(reserve(t.ctx, d.id, t.user('B'), { size: 'UK 7', idempotencyKey: 'key-00002' }))).toBe('sold_out');
    // the fast path: no claim is written for C at all
    const c = t.user('C');
    expect(await code(reserve(t.ctx, d.id, c, { size: 'UK 7', idempotencyKey: 'key-00003' }))).toBe('sold_out');
    expect((await myStatus(t.ctx, d.id, c)).claim).toBeNull();
    // A never pays; the sweeper returns the unit and clears the marker
    t.advance(61_000);
    await sweepAll(t.ctx);
    expect((await reserve(t.ctx, d.id, c, { size: 'UK 7', idempotencyKey: 'key-00004' })).status).toBe('held');
  });

  it('does not expire a hold that was paid', async () => {
    const d = await createDrop(t.ctx, dropInput({ sizes: [{ size: 'UK 7', stock: 1 }] }));
    const a = t.user('A');
    await reserve(t.ctx, d.id, a, { size: 'UK 7', idempotencyKey: 'key-00001' });
    await checkout(t.ctx, d.id, a);
    t.advance(120_000);
    expect(await sweepAll(t.ctx)).toMatchObject({ expired: 0 });
    expect((await getStats(t.ctx, d.id)).totals.remaining).toBe(0);
  });
});
