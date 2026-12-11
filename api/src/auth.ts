import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Ctx } from './context.js';
import { forbidden, unauthorized } from './errors.js';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export interface Session {
  userId: string;
  name: string;
}

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const sign = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('base64url');

/** Issues a signed guest session. Stateless: verifying it needs no database read. */
export function issueSession(ctx: Ctx, name: string) {
  const session: Session = { userId: randomUUID(), name };
  const body = b64(JSON.stringify({ u: session.userId, n: name, exp: ctx.now() + SESSION_TTL_MS }));
  return { ...session, token: `${body}.${sign(ctx.sessionSecret, body)}` };
}

export function verifySession(ctx: Ctx, header: string | undefined): Session {
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!token) throw unauthorized();
  const [body, sig] = token.split('.');
  if (!body || !sig) throw unauthorized('Malformed session.');
  const expected = Buffer.from(sign(ctx.sessionSecret, body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw unauthorized('Bad session.');
  const data = JSON.parse(Buffer.from(body, 'base64url').toString()) as { u: string; n: string; exp: number };
  if (data.exp < ctx.now()) throw unauthorized('Session expired, sign in again.');
  return { userId: data.u, name: data.n };
}

export function requireAdmin(ctx: Ctx, header: string | undefined) {
  const given = Buffer.from(header ?? '');
  const expected = Buffer.from(ctx.adminToken);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw forbidden('Admin token required.');
}
