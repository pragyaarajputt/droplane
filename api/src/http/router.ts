import { ZodError } from 'zod';
import { issueSession, requireAdmin, verifySession } from '../auth.js';
import type { Ctx } from '../context.js';
import { HttpError, badRequest, notFound } from '../errors.js';
import { createDrop, getDropCached, getStats, listDrops, phaseOf, type Drop } from '../service/drops.js';
import { checkout, myStatus, reserve } from '../service/purchase.js';
import { draw, enter, fairness } from '../service/raffle.js';
import { sweepAll } from '../service/sweeper.js';

export interface Req {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body?: string;
}
export interface Res {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const CORS = {
  'access-control-allow-origin': process.env.WEB_ORIGIN ?? '*',
  'access-control-allow-headers': 'content-type, authorization, x-admin-token',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const json = (status: number, data: unknown): Res => ({ status, headers: { 'content-type': 'application/json', ...CORS }, body: JSON.stringify(data) });

/** Public shape of a drop: never includes the raffle seed before the draw. */
function publicDrop(d: Drop, now: number) {
  const { seed, ...rest } = d;
  return { ...rest, ...(d.status === 'drawn' ? { seed } : {}), phase: phaseOf(d, now), serverTime: now };
}

function parseBody(body?: string): unknown {
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw badRequest('Body must be JSON.');
  }
}

type Handler = (ctx: Ctx, req: Req, params: string[]) => Promise<[number, unknown]>;
const routes: [string, RegExp, Handler][] = [
  ['GET', /^\/health$/, async (ctx) => [200, { ok: true, time: ctx.now() }]],
  [
    'POST',
    /^\/session$/,
    async (ctx, req) => {
      const { name } = parseBody(req.body) as { name?: unknown };
      if (typeof name !== 'string' || !/^[\p{L}\p{N} ._-]{2,24}$/u.test(name.trim())) throw badRequest('Pick a display name of 2-24 letters or numbers.');
      return [201, issueSession(ctx, name.trim())];
    },
  ],
  ['GET', /^\/drops$/, async (ctx) => [200, (await listDrops(ctx)).map((d) => publicDrop(d, ctx.now()))]],
  [
    'POST',
    /^\/drops$/,
    async (ctx, req) => {
      requireAdmin(ctx, req.headers['x-admin-token']);
      return [201, publicDrop(await createDrop(ctx, parseBody(req.body)), ctx.now())];
    },
  ],
  ['GET', /^\/drops\/([\w-]+)$/, async (ctx, _r, [id]) => [200, publicDrop(await getDropCached(ctx, id!), ctx.now())]],
  ['GET', /^\/drops\/([\w-]+)\/stats$/, async (ctx, _r, [id]) => [200, await getStats(ctx, id!)]],
  ['GET', /^\/drops\/([\w-]+)\/fairness$/, async (ctx, _r, [id]) => [200, await fairness(ctx, id!)]],
  ['GET', /^\/drops\/([\w-]+)\/me$/, async (ctx, req, [id]) => [200, await myStatus(ctx, id!, verifySession(ctx, req.headers.authorization))]],
  ['POST', /^\/drops\/([\w-]+)\/enter$/, async (ctx, req, [id]) => [201, await enter(ctx, id!, verifySession(ctx, req.headers.authorization), parseBody(req.body))]],
  ['POST', /^\/drops\/([\w-]+)\/reserve$/, async (ctx, req, [id]) => [201, await reserve(ctx, id!, verifySession(ctx, req.headers.authorization), parseBody(req.body))]],
  ['POST', /^\/drops\/([\w-]+)\/checkout$/, async (ctx, req, [id]) => [200, await checkout(ctx, id!, verifySession(ctx, req.headers.authorization))]],
  [
    'POST',
    /^\/drops\/([\w-]+)\/draw$/,
    async (ctx, req, [id]) => {
      requireAdmin(ctx, req.headers['x-admin-token']);
      return [200, await draw(ctx, id!)];
    },
  ],
  [
    'POST',
    /^\/admin\/sweep$/,
    async (ctx, req) => {
      requireAdmin(ctx, req.headers['x-admin-token']);
      return [200, await sweepAll(ctx)];
    },
  ],
];

export async function route(ctx: Ctx, req: Req): Promise<Res> {
  if (req.method === 'OPTIONS') return { status: 204, headers: CORS, body: '' };
  const path = req.path.replace(/\/+$/, '') || '/';
  try {
    for (const [method, re, handler] of routes) {
      const m = re.exec(path);
      if (m && method === req.method) {
        const [status, data] = await handler(ctx, req, m.slice(1));
        return json(status, data);
      }
    }
    throw notFound('No such route.');
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.code, message: err.message });
    if (err instanceof ZodError) return json(400, { error: 'bad_request', message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') });
    console.error(err);
    return json(500, { error: 'internal', message: 'Something went wrong.' });
  }
}
