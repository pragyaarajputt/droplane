export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://127.0.0.1:4000';

export type Phase = 'upcoming' | 'open' | 'closed' | 'drawn';
export interface Drop {
  id: string;
  name: string;
  tagline: string;
  colorway: string;
  priceInr: number;
  mode: 'fcfs' | 'raffle';
  sizes: { size: string; stock: number; shards: number }[];
  opensAt: number;
  closesAt: number;
  checkoutWindowSec: number;
  status: 'live' | 'drawing' | 'drawn';
  seedHash?: string;
  seed?: string;
  phase: Phase;
  serverTime: number;
}
export interface Stats {
  at: number;
  phase: Phase;
  sizes: { size: string; initial: number; remaining: number; shards: number[] }[];
  totals: { initial: number; remaining: number; sold: number };
  counters: Record<'entries' | 'reserved' | 'paid' | 'soldOut' | 'duplicate' | 'expired' | 'promoted', number>;
}
export interface Claim {
  status: 'pending' | 'held' | 'paid' | 'expired';
  size: string;
  via: 'fcfs' | 'raffle';
  expiresAt?: number;
  orderId?: string;
  paidAt?: number;
}
export interface MyStatus {
  claim: Claim | null;
  entry: { size: string; at: number; result: 'pending' | 'won' | 'waitlist' | 'promoted'; rank?: number } | null;
}
export type Fairness =
  | { dropId: string; seedHash: string; algorithm: string; drawn: false }
  | { dropId: string; seedHash: string; algorithm: string; drawn: true; seed: string; drawnAt: number; sizes: { size: string; stock: number; entrants: string[]; winners: string[] }[] };
export interface Session {
  token: string;
  userId: string;
  name: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface Options {
  body?: unknown;
  token?: string;
  admin?: string;
  /** Only for requests that are safe to repeat (GETs, or POSTs carrying an idempotency key). */
  retries?: number;
}

export async function api<T>(method: string, path: string, { body, token, admin, retries = 0 }: Options = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${API_URL}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(admin ? { 'x-admin-token': admin } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
        continue;
      }
      throw new ApiError(0, 'network', 'Could not reach DropLane. Check your connection and try again.');
    }
    const data = await res.json().catch(() => null);
    if (res.ok) return data as T;
    if (res.status >= 500 && attempt < retries) {
      await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
      continue;
    }
    throw new ApiError(res.status, data?.error ?? 'unknown', data?.message ?? `Request failed (${res.status}).`);
  }
}

const SESSION_KEY = 'droplane.session';
export const loadSession = (): Session | null => {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null');
  } catch {
    return null;
  }
};
export const saveSession = (s: Session | null) => (s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY));

export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const styleCode = (id: string) => `DL-${id.toUpperCase()}`;
export const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const dayOf = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
export function clock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
