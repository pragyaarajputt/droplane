import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { route } from '../src/http/router.js';
import { dropInput, setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await route(t.ctx, { method, path, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: res.body ? JSON.parse(res.body) : null };
};

describe('HTTP API', () => {
  it('needs the admin token to create drops', async () => {
    expect((await call('POST', '/drops', dropInput())).status).toBe(403);
    const ok = await call('POST', '/drops', dropInput(), { 'x-admin-token': t.ctx.adminToken });
    expect(ok.status).toBe(201);
    expect((await call('GET', '/drops')).data).toHaveLength(1);
  });

  it('never returns the raffle seed before the draw', async () => {
    const created = await call('POST', '/drops', dropInput({ mode: 'raffle' }), { 'x-admin-token': t.ctx.adminToken });
    expect(created.data.seedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(created.data.seed).toBeUndefined();
    expect((await call('GET', `/drops/${created.data.id}`)).data.seed).toBeUndefined();
  });

  it('runs the full buyer flow over HTTP', async () => {
    const { data: drop } = await call('POST', '/drops', dropInput(), { 'x-admin-token': t.ctx.adminToken });
    const { data: s } = await call('POST', '/session', { name: 'Riya' });
    const auth = { authorization: `Bearer ${s.token}` };
    expect((await call('POST', `/drops/${drop.id}/reserve`, { size: 'UK 7', idempotencyKey: 'abcdefgh' })).status).toBe(401);
    expect((await call('POST', `/drops/${drop.id}/reserve`, { size: 'UK 7', idempotencyKey: 'abcdefgh' }, auth)).data.status).toBe('held');
    expect((await call('POST', `/drops/${drop.id}/checkout`, undefined, auth)).data.status).toBe('paid');
    expect((await call('GET', `/drops/${drop.id}/me`, undefined, auth)).data.claim.status).toBe('paid');
  });

  it('rejects tampered sessions and bad input with clear errors', async () => {
    const { data: drop } = await call('POST', '/drops', dropInput(), { 'x-admin-token': t.ctx.adminToken });
    const { data: s } = await call('POST', '/session', { name: 'Riya' });
    const forged = s.token.replace(/.$/, (c: string) => (c === 'A' ? 'B' : 'A'));
    expect((await call('GET', `/drops/${drop.id}/me`, undefined, { authorization: `Bearer ${forged}` })).status).toBe(401);
    const bad = await call('POST', `/drops/${drop.id}/reserve`, { size: 'UK 7' }, { authorization: `Bearer ${s.token}` });
    expect(bad.status).toBe(400);
    expect(bad.data.message).toContain('idempotencyKey');
    expect((await call('POST', '/session', { name: '<script>' })).status).toBe(400);
    expect((await call('GET', '/nope')).status).toBe(404);
  });
});
