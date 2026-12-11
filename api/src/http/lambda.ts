import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { ctxFromEnv } from '../context.js';
import { route } from './router.js';

const ctx = ctxFromEnv(); // created once per Lambda instance and reused across invocations

/** API Gateway HTTP API (payload v2) entry point. */
export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  const body = event.body && event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body;
  const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const res = await route(ctx, { method: event.requestContext.http.method, path: event.rawPath, headers, body });
  return { statusCode: res.status, headers: res.headers, body: res.body };
}
