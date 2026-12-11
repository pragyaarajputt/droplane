/**
 * Fires thousands of concurrent buyers at a first-come drop and checks the invariants that matter:
 * never oversell, at most one pair per buyer, retries are idempotent, stock ends at zero.
 *
 *   npm run loadtest                         # in-process API + in-memory DynamoDB
 *   npm run loadtest -- --url http://...     # against a running API (dev or AWS); needs ADMIN_TOKEN
 *   npm run loadtest -- --buyers 10000 --stock 600 --concurrency 800
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Agent, fetch } from 'undici';
import { DEV_ADMIN_TOKEN, startLocalStack } from './local-stack.js';

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1]! : def;
};
const BUYERS = Number(arg('buyers', '5000'));
const STOCK = Number(arg('stock', '500'));
const CONCURRENCY = Number(arg('concurrency', '500'));
const SHARDS = Number(arg('shards', '8'));
const external = arg('url', '');
const admin = process.env.ADMIN_TOKEN ?? DEV_ADMIN_TOKEN;

const stack = external ? null : await startLocalStack(0);
const API = external || stack!.url;
// Like a fleet of app clients: a pool of keep-alive connections, not a new socket per request.
const dispatcher = new Agent({ connections: Number(arg('connections', '128')), keepAliveTimeout: 30_000, pipelining: 1 });

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const t0 = performance.now();
  const res = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined, dispatcher });
  const data = (await res.json().catch(() => null)) as any;
  return { status: res.status, data, ms: performance.now() - t0 };
}

async function pool<T>(items: T[], limit: number, fn: (t: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!);
  }));
}

// Demand is uneven in real drops: mid sizes sell out first, then buyers fall back to a neighbour.
const SIZES = ['UK 6', 'UK 7', 'UK 8', 'UK 9', 'UK 10'];
const WEIGHTS = [0.1, 0.2, 0.3, 0.25, 0.15];
const pickSize = () => {
  let r = Math.random();
  for (let i = 0; i < SIZES.length; i++) if ((r -= WEIGHTS[i]!) <= 0) return SIZES[i]!;
  return SIZES[SIZES.length - 1]!;
};

const perSize = Math.floor(STOCK / SIZES.length);
const created = await call('POST', '/drops', {
  name: `Load test ${new Date().toISOString().slice(11, 19)}`,
  tagline: `${BUYERS} buyers chasing ${perSize * SIZES.length} pairs`,
  priceInr: 9999,
  mode: 'fcfs',
  sizes: SIZES.map((size) => ({ size, stock: perSize })),
  opensAt: Date.now() - 1000,
  closesAt: Date.now() + 3_600_000,
  maxShards: SHARDS,
}, { 'x-admin-token': admin });
if (created.status !== 201) throw new Error(`could not create drop: ${JSON.stringify(created.data)}`);
const drop = created.data;
console.log(`api ${API}`);
console.log(`drop ${drop.id}: ${BUYERS} buyers, ${perSize * SIZES.length} pairs, ${SHARDS} shards/size, ${CONCURRENCY} in flight`);

const sessions: { token: string; userId: string }[] = [];
await pool(Array.from({ length: BUYERS }, (_, i) => i), CONCURRENCY, async (i) => {
  const r = await call('POST', '/session', { name: `buyer ${i}` });
  sessions.push(r.data);
});

const latencies: number[] = [];
const outcomes: Record<string, number> = {};
// userId -> the distinct idempotency keys that came back with a held pair (must be at most one)
const heldBy = new Map<string, Set<string>>();
const record = (r: { status: number; data: any; ms: number }) => {
  latencies.push(r.ms);
  const key = r.status < 300 ? 'held' : r.data?.error ?? String(r.status);
  outcomes[key] = (outcomes[key] ?? 0) + 1;
  return r;
};

const started = performance.now();
await pool(sessions, CONCURRENCY, async (s) => {
  const auth = { authorization: `Bearer ${s.token}` };
  const attempt = async (size: string, idempotencyKey: string) => {
    const r = await call('POST', `/drops/${drop.id}/reserve`, { size, idempotencyKey }, auth);
    record(r);
    if (r.status < 300) heldBy.set(s.userId, (heldBy.get(s.userId) ?? new Set()).add(idempotencyKey));
    return r;
  };
  const key = randomUUID();
  let size = pickSize();
  let r = await attempt(size, key);
  if (Math.random() < 0.1) {
    // a flaky network makes the app retry the exact same request
    const retry = await attempt(size, key);
    if (r.status !== retry.status) outcomes.retryMismatch = (outcomes.retryMismatch ?? 0) + 1;
  }
  if (Math.random() < 0.05) {
    // an impatient double-click sends a second, different request
    await attempt(pickSize(), randomUUID());
  }
  if (r.data?.error === 'sold_out' && Math.random() < 0.5) {
    size = SIZES[(SIZES.indexOf(size) + 1) % SIZES.length]!;
    r = await attempt(size, randomUUID());
  }
});
const seconds = (performance.now() - started) / 1000;

const stats = (await call('GET', `/drops/${drop.id}/stats`)).data;
latencies.sort((a, b) => a - b);
const pct = (p: number) => Math.round(latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))]! * 10) / 10;
const totalStock = perSize * SIZES.length;
const sold = stats.totals.sold as number;
const checks = {
  neverOversold: sold <= totalStock && stats.sizes.every((s: any) => s.remaining >= 0 && s.shards.every((n: number) => n >= 0)),
  soldOutCompletely: stats.totals.remaining === 0,
  onePairPerBuyer: [...heldBy.values()].every((keys) => keys.size === 1),
  holdsMatchStock: heldBy.size === sold && stats.counters.reserved === sold,
  retriesIdempotent: !outcomes.retryMismatch,
};

const report = {
  ranAt: new Date().toISOString(),
  target: external ? 'external API' : 'local API + in-memory DynamoDB (dynalite)',
  buyers: BUYERS,
  stock: totalStock,
  shardsPerSize: SHARDS,
  concurrency: CONCURRENCY,
  requests: latencies.length,
  seconds: Math.round(seconds * 100) / 100,
  requestsPerSecond: Math.round(latencies.length / seconds),
  latencyMs: { p50: pct(50), p95: pct(95), p99: pct(99), max: pct(100) },
  outcomes,
  sold,
  heldBuyers: heldBy.size,
  reservedCounter: stats.counters.reserved,
  sizes: stats.sizes.map((s: any) => ({ size: s.size, initial: s.initial, remaining: s.remaining })),
  checks,
  passed: Object.values(checks).every(Boolean),
};
console.log(JSON.stringify(report, null, 2));

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../../web/public/loadtest/latest.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.log(`report written to ${out}`);
await stack?.close();
process.exit(report.passed ? 0 : 1);
