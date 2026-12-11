import { issueSession } from './auth.js';
import type { Ctx } from './context.js';
import { HttpError } from './errors.js';
import { createDrop, getStats, listDrops, phaseOf, type Drop } from './service/drops.js';
import { checkout, reserve } from './service/purchase.js';
import { draw, enter, fairness } from './service/raffle.js';
import { sweepAll } from './service/sweeper.js';

/**
 * Demo mode for the public preview: seeds releases, keeps a draw cycling every few minutes, and runs
 * simulated shoppers through the real service code so the stockroom moves. Nothing here bypasses the
 * purchase rules; the bots use the same reserve/enter/checkout paths as people do.
 */
const MIN = 60_000;
const SIZES = ['UK 6', 'UK 7', 'UK 8', 'UK 9', 'UK 10', 'UK 11'];
const sizes = (stock: number) => SIZES.map((size) => ({ size, stock }));
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;
const RAFFLE_MINUTES = Number(process.env.DEMO_RAFFLE_MINUTES ?? 15);

export async function seedDemo(ctx: Ctx, { fcfsOpensInMs = 0 } = {}) {
  const now = ctx.now();
  const drops = [
    await createDrop(ctx, {
      name: 'Aero Runner 01',
      tagline: 'Ember. Carbon plate, knit upper, 240 pairs.',
      colorway: '#ff5a1f',
      priceInr: 14995,
      mode: 'fcfs',
      sizes: sizes(40),
      opensAt: now + fcfsOpensInMs - (fcfsOpensInMs ? 0 : MIN),
      closesAt: now + 30 * 24 * 60 * MIN,
      checkoutWindowSec: 300,
    }),
    await newRaffle(ctx),
    await createDrop(ctx, {
      name: 'Trail Shell GTX',
      tagline: 'Moss. Waterproof trail runner.',
      colorway: '#2fbf71',
      priceInr: 12495,
      mode: 'fcfs',
      sizes: sizes(30),
      opensAt: now + 24 * 60 * MIN,
      closesAt: now + 26 * 60 * MIN,
      checkoutWindowSec: 300,
    }),
  ];
  return drops;
}

function newRaffle(ctx: Ctx) {
  const now = ctx.now();
  return createDrop(ctx, {
    name: 'Court Classic 86',
    tagline: `Ice. Drawn every ${RAFFLE_MINUTES} minutes in this demo; anyone can check the result.`,
    colorway: '#3d7bff',
    priceInr: 10995,
    mode: 'raffle',
    sizes: sizes(4),
    opensAt: now - 1000,
    closesAt: now + RAFFLE_MINUTES * MIN,
    checkoutWindowSec: 180,
  });
}

const swallow = (err: unknown) => {
  if (!(err instanceof HttpError)) console.error(err);
};

/** One tick of simulated activity. Runs every few seconds. */
export async function demoTick(ctx: Ctx) {
  await sweepAll(ctx);
  const drops = await listDrops(ctx);
  const now = ctx.now();

  for (const d of drops) {
    const phase = phaseOf(d, now);
    if (d.mode === 'fcfs' && phase === 'open') await shop(ctx, d);
    if (d.mode === 'raffle' && phase === 'open' && Math.random() < 0.5) {
      const bot = issueSession(ctx, 'Demo shopper');
      botIds.add(bot.userId);
      await enter(ctx, d.id, bot, { size: pick(SIZES) }).catch(swallow);
    }
    if (d.mode === 'raffle' && phase === 'closed' && d.status === 'live') {
      await draw(ctx, d.id).catch(swallow);
      await payForSomeWinners(ctx, d);
    }
  }

  // Keep one draw open at all times; old drawn ones stay listed so their results can be checked.
  const raffles = drops.filter((d) => d.mode === 'raffle');
  if (!raffles.some((d) => phaseOf(d, now) === 'open' || phaseOf(d, now) === 'upcoming')) {
    await newRaffle(ctx);
  }
}

/** Only these users are ever acted for. Real visitors are never paid for or touched. */
const botIds = new Set<string>();

/** Simulated shoppers buy until about half the stock is gone, so real visitors can still get a pair. */
async function shop(ctx: Ctx, d: Drop) {
  const stats = await getStats(ctx, d.id);
  if (stats.totals.remaining <= stats.totals.initial * 0.5) return;
  const n = 1 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    const bot = issueSession(ctx, 'Demo shopper');
    try {
      await reserve(ctx, d.id, bot, { size: pick(SIZES.slice(1, 5)), idempotencyKey: crypto.randomUUID() });
      if (Math.random() < 0.75) await checkout(ctx, d.id, bot);
    } catch (err) {
      swallow(err);
    }
  }
}

/** Most simulated winners pay; the rest let the hold run out, which passes the pair down the waitlist. */
async function payForSomeWinners(ctx: Ctx, d: Drop) {
  const f = await fairness(ctx, d.id);
  if (!f.drawn) return;
  for (const s of f.sizes) {
    for (const userId of s.winners) {
      if (!botIds.has(userId)) continue; // a real visitor won: leave their pair to them
      if (Math.random() < 0.6) await checkout(ctx, d.id, { userId, name: 'Demo shopper' }).catch(swallow);
    }
  }
}
