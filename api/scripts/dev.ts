import { seedDemo } from '../src/demo.js';
import { sweepAll } from '../src/service/sweeper.js';
import { DEV_ADMIN_TOKEN, startLocalStack } from './local-stack.js';

const PORT = Number(process.env.PORT ?? 4000);
const stack = await startLocalStack(PORT, { dbProcess: false });
// The first-come release opens 45 s after start, so the countdown is visible locally.
const seeded = await seedDemo(stack.ctx, { fcfsOpensInMs: 45_000 });
setInterval(() => sweepAll(stack.ctx).catch((e) => console.error('sweep failed', e)), 5000);

console.log(`DropLane API on ${stack.url} (in-memory DynamoDB; data resets on restart)`);
console.log(`Admin token: ${DEV_ADMIN_TOKEN}`);
for (const d of seeded) console.log(`  ${d.mode.padEnd(6)} ${d.name.padEnd(18)} /drops/${d.id}`);
console.log('Run `npm run demo` instead to also simulate shoppers and a cycling draw.');
