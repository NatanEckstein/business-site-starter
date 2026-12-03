import { NextResponse } from 'next/server';

/**
 * One response shape for the whole API, so a client never has to guess.
 * Error messages are written for a person and never expose internals.
 */

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, string> };
  requestId?: string;
}

const NO_STORE = { 'cache-control': 'no-store' } as const;

export function apiOk<T>(data: T, init: { status?: number; headers?: Record<string, string> } = {}): NextResponse {
  return NextResponse.json(data as object, {
    status: init.status ?? 200,
    headers: { ...NO_STORE, ...(init.headers ?? {}) },
  });
}

export function apiError(
  status: number,
  code: string,
  message: string,
  details?: Record<string, string>,
  requestId?: string,
): NextResponse {
  const body: ApiErrorBody = { error: { code, message, ...(details ? { details } : {}) } };
  if (requestId) body.requestId = requestId;
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export const Errors = {
  unauthorized: () => apiError(401, 'unauthorized', 'נדרשת התחברות.'),
  forbidden: (scope?: string) =>
    apiError(403, 'forbidden', scope ? `אין הרשאה לפעולה זו (${scope}).` : 'אין הרשאה לפעולה זו.'),
  notFound: (what = 'הפריט') => apiError(404, 'not_found', `${what} לא נמצא.`),
  badRequest: (message = 'הבקשה אינה תקינה.', details?: Record<string, string>) =>
    apiError(400, 'bad_request', message, details),
  conflict: (message: string) => apiError(409, 'conflict', message),
  tooMany: (retryAfterMs: number) =>
    NextResponse.json(
      { error: { code: 'rate_limited', message: 'יותר מדי בקשות. נסה שוב בעוד רגע.' } } satisfies ApiErrorBody,
      { status: 429, headers: { ...NO_STORE, 'retry-after': String(Math.ceil(retryAfterMs / 1000)) } },
    ),
  server: () => apiError(500, 'server_error', 'אירעה שגיאה בשרת. נסה שוב.'),
  payloadTooLarge: (message = 'הקובץ או הבקשה גדולים מדי.') => apiError(413, 'payload_too_large', message),
};
