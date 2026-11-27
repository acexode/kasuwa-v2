import { HttpException } from '@nestjs/common';
import type { ProblemDetails } from '@kasuwa/shared';
import { z } from 'zod';

export type FieldError = { field: string; message: string };

/** Throw this from services/controllers; the global filter renders RFC 7807 `application/problem+json`. */
export class ProblemException extends HttpException {
  constructor(
    status: number,
    readonly title: string,
    readonly detail?: string,
    readonly errors?: FieldError[],
    readonly slug?: string,
  ) {
    super({ title, detail, errors }, status);
  }
}

export const badRequest = (detail: string, errors?: FieldError[]) => new ProblemException(400, 'Bad Request', detail, errors, 'validation');
export const unauthorized = (detail = 'Authentication required') => new ProblemException(401, 'Unauthorized', detail, undefined, 'unauthorized');
export const forbidden = (detail = 'You do not have permission to do this') => new ProblemException(403, 'Forbidden', detail, undefined, 'forbidden');
export const notFound = (detail = 'Not found') => new ProblemException(404, 'Not Found', detail, undefined, 'not-found');
export const conflict = (detail: string, errors?: FieldError[]) => new ProblemException(409, 'Conflict', detail, errors, 'conflict');
export const unprocessable = (detail: string, errors?: FieldError[]) => new ProblemException(422, 'Unprocessable Entity', detail, errors, 'unprocessable');
export const preconditionFailed = (detail: string) => new ProblemException(412, 'Precondition Failed', detail, undefined, 'precondition-failed');

export function zodErrors(error: z.ZodError, prefix = ''): FieldError[] {
  return error.issues.map((i) => ({
    field: [prefix, ...i.path.map(String)].filter(Boolean).join('.'),
    message: i.message,
  }));
}

/** Validates input against a zod schema or throws a 400 with per-field errors. */
export function parse<S extends z.ZodType>(schema: S, input: unknown, what = 'Request'): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw badRequest(`${what} validation failed`, zodErrors(r.error));
  return r.data;
}

const TYPE_BASE = 'https://kasuwa.dev/problems/';
const TITLES: Record<number, string> = {
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict',
  412: 'Precondition Failed', 413: 'Payload Too Large', 422: 'Unprocessable Entity', 429: 'Too Many Requests',
  500: 'Internal Server Error', 503: 'Service Unavailable',
};

type PgLike = { code?: string; message?: string; detail?: string; constraint?: string; cause?: unknown };

/** drizzle wraps driver errors; walk `.cause` to find the Postgres error. */
export function findPgError(err: unknown): PgLike | undefined {
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur && typeof cur === 'object'; i++) {
    const c = cur as PgLike;
    if (typeof c.code === 'string' && /^[0-9A-Z]{5}$/.test(c.code)) return c;
    cur = c.cause;
  }
  return undefined;
}

export function toProblem(err: unknown): ProblemDetails {
  if (err instanceof ProblemException) {
    return { type: TYPE_BASE + (err.slug ?? 'error'), title: err.title, status: err.getStatus(), detail: err.detail, errors: err.errors };
  }
  if (err instanceof z.ZodError) {
    return { type: TYPE_BASE + 'validation', title: 'Bad Request', status: 400, detail: 'Validation failed', errors: zodErrors(err) };
  }
  if (err instanceof HttpException) {
    const status = err.getStatus();
    const body = err.getResponse();
    const errs = typeof body === 'object' && body && Array.isArray((body as { errors?: unknown }).errors) ? ((body as { errors: FieldError[] }).errors) : undefined;
    const detail = typeof body === 'string' ? body : ((body as { message?: string | string[] }).message ?? err.message);
    return { type: TYPE_BASE + 'http', title: TITLES[status] ?? err.name, status, detail: Array.isArray(detail) ? detail.join('; ') : detail, errors: errs };
  }
  const pg = findPgError(err);
  if (pg?.code) {
    switch (pg.code) {
      case '23505': return { type: TYPE_BASE + 'conflict', title: 'Conflict', status: 409, detail: 'A record with these unique values already exists' };
      case '23503': return { type: TYPE_BASE + 'conflict', title: 'Conflict', status: 409, detail: 'Referenced record does not exist or is still in use' };
      case '23502': return { type: TYPE_BASE + 'validation', title: 'Bad Request', status: 400, detail: 'A required value is missing' };
      case '22P02': case '22007': case '22003': return { type: TYPE_BASE + 'validation', title: 'Bad Request', status: 400, detail: 'A value has an invalid format' };
      case '42501': return { type: TYPE_BASE + 'forbidden', title: 'Forbidden', status: 403, detail: 'Row-level security denied this operation' };
      case '57014': return { type: TYPE_BASE + 'timeout', title: 'Service Unavailable', status: 503, detail: 'Query timed out' };
    }
  }
  return { type: TYPE_BASE + 'internal', title: 'Internal Server Error', status: 500, detail: 'Unexpected error' };
}
