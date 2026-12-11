import { createDrop } from '../src/service/drops.js';
import { sweepAll } from '../src/service/sweeper.js';
import { DEV_ADMIN_TOKEN, startLocalStack } from './local-stack.js';

const PORT = Number(process.env.PORT ?? 4000);
const stack = await startLocalStack(PORT, { dbProcess: false });
const now = Date.now();
const MIN = 60_000;
const sizes = (stock: number) => ['UK 6', 'UK 7', 'UK 8', 'UK 9', 'UK 10', 'UK 11'].map((size) => ({ size, stock }));

const seeded = [
  await createDrop(stack.ctx, {
    name: 'Aero Runner 01',
    tagline: 'Ember. Carbon plate, knit upper, 360 pairs.',
    colorway: '#ff5a1f',
    priceInr: 14995,
    mode: 'fcfs',
    sizes: sizes(60),
    opensAt: now + 45_000,
    closesAt: now + 180 * MIN,
    checkoutWindowSec: 300,
  }),
  await createDrop(stack.ctx, {
    name: 'Court Classic 86',
    tagline: 'Ice. Entries by draw, verifiable by anyone.',
    colorway: '#3d7bff',
    priceInr: 10995,
    mode: 'raffle',
    sizes: sizes(8),
    opensAt: now - MIN,
    closesAt: now + 10 * MIN,
    checkoutWindowSec: 600,
  }),
  await createDrop(stack.ctx, {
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

setInterval(() => sweepAll(stack.ctx).catch((e) => console.error('sweep failed', e)), 5000);

console.log(`DropLane API on ${stack.url} (in-memory DynamoDB; data resets on restart)`);
console.log(`Admin token: ${DEV_ADMIN_TOKEN}`);
for (const d of seeded) console.log(`  ${d.mode.padEnd(6)} ${d.name.padEnd(18)} /drops/${d.id}`);
