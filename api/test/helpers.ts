import dynalite from 'dynalite';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { ensureTable, makeClients } from '../src/db.js';
import type { Ctx } from '../src/context.js';
import { issueSession } from '../src/auth.js';
import { clearDropCache, createDrop, type DropInput } from '../src/service/drops.js';
import { clearSoldOutCache } from '../src/service/stock.js';

/** Starts an in-memory DynamoDB (dynalite) and returns a ctx with a clock the test controls. */
export async function setup() {
  const server = dynalite({ createTableMs: 0, deleteTableMs: 0, updateTableMs: 0 });
  await new Promise<void>((r) => server.listen(0, () => r()));
  const port = (server.address() as AddressInfo).port;
  const { raw, doc } = makeClients(`http://127.0.0.1:${port}`);
  const table = `t_${randomUUID().slice(0, 8)}`;
  await ensureTable(raw, table);
  let now = 1_800_000_000_000;
  const ctx: Ctx = {
    doc,
    table,
    now: () => now,
    random: Math.random,
    sessionSecret: 'x'.repeat(32),
    adminToken: 'admin-token-123456',
  };
  clearDropCache();
  clearSoldOutCache();
  return {
    ctx,
    advance: (ms: number) => {
      now += ms;
      clearDropCache();
    },
    user: (name = 'Asha') => issueSession(ctx, name),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

export function dropInput(over: Partial<DropInput> = {}): DropInput {
  return {
    name: 'Aero Runner 01',
    priceInr: 12995,
    mode: 'fcfs',
    sizes: [
      { size: 'UK 7', stock: 5 },
      { size: 'UK 8', stock: 3 },
    ],
    opensAt: 1_800_000_000_000 - 1000,
    closesAt: 1_800_000_000_000 + 3_600_000,
    checkoutWindowSec: 60,
    ...over,
  };
}

export { createDrop };
