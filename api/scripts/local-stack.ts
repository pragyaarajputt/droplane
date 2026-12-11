import dynalite from 'dynalite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { ensureTable, makeClients } from '../src/db.js';
import type { Ctx } from '../src/context.js';
import { startServer } from '../src/http/local.js';

export const DEV_ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? 'dev-admin-token-change-me';

/** In-memory dynalite in a child process, so the database does not share the API's event loop. */
/** dynalite's CLI reads --port 0 as "unset" and falls back to 4567, so pick a free port ourselves. */
async function freePort() {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  return port;
}

async function startDbProcess() {
  const cli = createRequire(import.meta.url).resolve('dynalite/cli.js');
  const child = spawn(process.execPath, [cli, '--port', String(await freePort()), '--host', '127.0.0.1', '--createTableMs', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout.on('data', (b: Buffer) => {
      const m = /:(\d+)\s*$/m.exec(b.toString());
      if (m) resolve(Number(m[1]));
    });
    child.on('exit', (code) => reject(new Error(`dynalite exited (${code})`)));
  });
  return { port, close: async () => void child.kill() };
}

async function startDbInProcess() {
  const db = dynalite({ createTableMs: 0 });
  await new Promise<void>((r) => db.listen(0, '127.0.0.1', () => r()));
  return { port: (db.address() as AddressInfo).port, close: () => new Promise<void>((r) => db.close(() => r())) };
}

/** In-memory DynamoDB + the API on plain Node HTTP. Same code paths as Lambda. */
export async function startLocalStack(apiPort: number, { dbProcess = true, host = '127.0.0.1' } = {}) {
  const db = dbProcess ? await startDbProcess() : await startDbInProcess();
  const { raw, doc } = makeClients(`http://127.0.0.1:${db.port}`);
  const ctx: Ctx = {
    doc,
    table: 'droplane',
    now: Date.now,
    random: Math.random,
    sessionSecret: process.env.SESSION_SECRET ?? 'dev-session-secret-dev-session-secret',
    adminToken: DEV_ADMIN_TOKEN,
  };
  await ensureTable(raw, ctx.table);
  const server = await startServer(ctx, apiPort, host);
  const port = (server.address() as AddressInfo).port;
  return {
    ctx,
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise((r) => server.close(r));
      await db.close();
    },
  };
}
