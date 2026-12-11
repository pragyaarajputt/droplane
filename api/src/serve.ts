/**
 * Hosted demo server (Render): the same API on plain Node, with in-memory DynamoDB (dynalite).
 * Data lives only as long as the process; on restart the demo releases are seeded again.
 * The AWS deployment (infra/template.yaml) runs the same router on Lambda + real DynamoDB.
 */
import dynalite from 'dynalite';
import type { AddressInfo } from 'node:net';
import type { Ctx } from './context.js';
import { ensureTable, makeClients } from './db.js';
import { demoTick, seedDemo } from './demo.js';
import { startServer } from './http/local.js';

const need = (name: string, min: number) => {
  const v = process.env[name];
  if (!v || v.length < min) throw new Error(`${name} must be set (${min}+ chars).`);
  return v;
};

const db = dynalite({ createTableMs: 0 });
await new Promise<void>((r) => db.listen(0, '127.0.0.1', () => r()));
const { raw, doc } = makeClients(`http://127.0.0.1:${(db.address() as AddressInfo).port}`);
const ctx: Ctx = {
  doc,
  table: 'droplane',
  now: Date.now,
  random: Math.random,
  sessionSecret: need('SESSION_SECRET', 32),
  adminToken: need('ADMIN_TOKEN', 16),
};
await ensureTable(raw, ctx.table);
await seedDemo(ctx);

let ticking = false;
setInterval(async () => {
  if (ticking) return;
  ticking = true;
  try {
    await demoTick(ctx);
  } catch (err) {
    console.error('demo tick failed', err);
  } finally {
    ticking = false;
  }
}, 4000);

const port = Number(process.env.PORT ?? 4000);
await startServer(ctx, port, '0.0.0.0');
console.log(JSON.stringify({ msg: 'droplane demo api listening', port }));
