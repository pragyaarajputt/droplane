import { ctxFromEnv } from '../context.js';
import { sweepAll } from '../service/sweeper.js';

const ctx = ctxFromEnv();

/** Runs every minute from an EventBridge schedule (see infra/template.yaml). */
export async function handler() {
  const result = await sweepAll(ctx);
  console.log(JSON.stringify({ msg: 'sweep', ...result }));
  return result;
}
