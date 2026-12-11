/** An error that maps straight to an HTTP response. `code` is stable for clients; `message` is for humans. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string) => new HttpError(400, 'bad_request', msg);
export const unauthorized = (msg = 'Sign in first.') => new HttpError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Not allowed.') => new HttpError(403, 'forbidden', msg);
export const notFound = (msg = 'Not found.') => new HttpError(404, 'not_found', msg);

/** True when DynamoDB rejected a write because its ConditionExpression was false. */
export function isConditionFailed(err: unknown): boolean {
  return (err as { name?: string })?.name === 'ConditionalCheckFailedException';
}
