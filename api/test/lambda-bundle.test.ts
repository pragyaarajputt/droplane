import dynalite from 'dynalite';
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureTable, makeClients } from '../src/db.js';

const bundle = resolve(__dirname, '../dist/lambda.mjs');
const server = dynalite({ createTableMs: 0 });

// Runs the esbuild output exactly as Lambda would load it. Skipped until `npm run build` has run.
describe.skipIf(!existsSync(bundle))('built Lambda bundle', () => {
  let handler: (e: unknown) => Promise<{ statusCode: number; body: string }>;
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, () => r()));
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await ensureTable(makeClients(endpoint).raw, 'bundle_test');
    Object.assign(process.env, { DYNAMO_ENDPOINT: endpoint, TABLE_NAME: 'bundle_test', SESSION_SECRET: 's'.repeat(32), ADMIN_TOKEN: 'bundle-admin-token' });
    ({ handler } = await import(pathToFileURL(bundle).href));
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const event = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => ({
    rawPath: path,
    headers,
    body: body ? Buffer.from(JSON.stringify(body)).toString('base64') : undefined,
    isBase64Encoded: true,
    requestContext: { http: { method } },
  });

  it('serves API Gateway v2 events end to end', async () => {
    expect((await handler(event('GET', '/health'))).statusCode).toBe(200);
    const now = Date.now();
    const created = await handler(
      event('POST', '/drops', { name: 'Bundle test', priceInr: 100, mode: 'fcfs', sizes: [{ size: 'UK 8', stock: 1 }], opensAt: now - 1000, closesAt: now + 60_000 }, { 'X-Admin-Token': 'bundle-admin-token' }),
    );
    expect(created.statusCode).toBe(201);
    const { id } = JSON.parse(created.body);
    const { token } = JSON.parse((await handler(event('POST', '/session', { name: 'Lambda' }))).body);
    const res = await handler(event('POST', `/drops/${id}/reserve`, { size: 'UK 8', idempotencyKey: 'bundle-key-1' }, { Authorization: `Bearer ${token}` }));
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body).status).toBe('held');
  });
});
