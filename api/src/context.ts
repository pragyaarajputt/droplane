import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { makeClients } from './db.js';

/** Everything a service call needs. Tests swap the clock and randomness to make runs repeatable. */
export interface Ctx {
  doc: DynamoDBDocumentClient;
  table: string;
  now: () => number;
  random: () => number;
  sessionSecret: string;
  adminToken: string;
}

export function ctxFromEnv(): Ctx {
  const { doc } = makeClients(process.env.DYNAMO_ENDPOINT || undefined);
  const sessionSecret = process.env.SESSION_SECRET;
  const adminToken = process.env.ADMIN_TOKEN;
  if (!sessionSecret || sessionSecret.length < 32) throw new Error('SESSION_SECRET must be set (32+ chars).');
  if (!adminToken || adminToken.length < 16) throw new Error('ADMIN_TOKEN must be set (16+ chars).');
  return {
    doc,
    table: process.env.TABLE_NAME ?? 'droplane',
    now: Date.now,
    random: Math.random,
    sessionSecret,
    adminToken,
  };
}
