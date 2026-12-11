import { createServer, type Server } from 'node:http';
import type { Ctx } from '../context.js';
import { route } from './router.js';

/** Serves the same router over plain Node HTTP for local dev, tests and the load test. */
export function startServer(ctx: Ctx, port: number, host = '127.0.0.1'): Promise<Server> {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const url = new URL(req.url ?? '/', 'http://local');
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
    const out = await route(ctx, { method: req.method ?? 'GET', path: url.pathname, headers, body: Buffer.concat(chunks).toString() || undefined });
    res.writeHead(out.status, out.headers).end(out.body);
  });
  server.keepAliveTimeout = 65_000;
  return new Promise((resolve) => server.listen(port, host, 4096, () => resolve(server)));
}
