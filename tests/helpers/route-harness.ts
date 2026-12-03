import { vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * A harness for calling route handlers the way a browser or an integration
 * would.
 *
 * Authorisation lives in `withAdmin`, which reads cookies and headers through
 * `next/headers`. Testing a rule by calling the service function underneath the
 * route proves the service works; it proves nothing about whether the route in
 * front of it asks. So the request context is faked here instead, and the tests
 * call the exported `GET`/`POST`/`PATCH`/`DELETE` themselves.
 *
 * Import this module (or `tests/admin-api.test.ts`, which does) before anything
 * that pulls in `next/headers`.
 */

interface RequestState {
  cookies: Map<string, string>;
  headers: Map<string, string>;
  /** Next's draft mode: on when the browser holds the draft-mode cookie. */
  draft: boolean;
}

const state: RequestState = { cookies: new Map(), headers: new Map(), draft: false };

/**
 * Every cookie written through `cookies()`, with the attributes it was written
 * with — a `__Host-` cookie set or deleted without `Secure` and `Path=/` is one
 * a browser silently ignores, so the attributes are part of what is tested.
 */
export const cookieWrites: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];

export function setRequestContext(init: {
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
  draft?: boolean;
} = {}): void {
  state.draft = init.draft ?? false;
  state.cookies = new Map(Object.entries(init.cookies ?? {}));
  state.headers = new Map(
    Object.entries(init.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]),
  );
}

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = state.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string, options: Record<string, unknown> = {}) => {
      state.cookies.set(name, value);
      cookieWrites.push({ name, value, options });
    },
    delete: (name: string) => { state.cookies.delete(name); },
  }),
  headers: async () => ({
    get: (name: string) => state.headers.get(name.toLowerCase()) ?? null,
  }),
  draftMode: async () => ({
    get isEnabled() { return state.draft; },
    enable: () => { state.draft = true; },
    disable: () => { state.draft = false; },
  }),
}));

/** Whether the request being handled ended with draft mode on. */
export function draftModeEnabled(): boolean {
  return state.draft;
}

export interface CallOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
  /** Same-origin by default; the CSRF path depends on it. */
  origin?: string | null;
}

export interface CallResult {
  status: number;
  body: Record<string, unknown>;
  /** Response headers, lower-cased — `location` for a redirect, `set-cookie` for a cookie. */
  headers: Record<string, string>;
}

/**
 * Invoke a route handler with a real `Request`, a faked request context and the
 * dynamic-segment params Next would have parsed from the URL.
 */
export async function callRoute(
  handler: (req: never, context: never) => Promise<Response>,
  url: string,
  params: Record<string, unknown>,
  options: CallOptions = {},
): Promise<CallResult> {
  const method = options.method ?? 'GET';
  const origin = options.origin === null ? undefined : (options.origin ?? 'https://test.example.com');
  const host = new URL(url).host;

  const cookieHeader = Object.entries(options.cookies ?? {}).map(([name, value]) => `${name}=${value}`).join('; ');
  const headers: Record<string, string> = {
    host,
    ...(origin ? { origin } : {}),
    ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
    // Cookies reach a route two ways — `cookies()` from next/headers and
    // `req.cookies` on the request — and a browser sends both, so both are set.
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
    ...options.headers,
  };

  setRequestContext({ cookies: options.cookies, headers });

  // A `NextRequest`, not a plain `Request`: the routes read `req.nextUrl`, so a
  // plain one would make the test pass or fail for the wrong reason.
  const request = new NextRequest(url, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const response = await handler(
    request as never,
    { params: Promise.resolve(params) } as never,
  );
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { raw: text };
  }
  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, key) => { responseHeaders[key.toLowerCase()] = value; });
  return { status: response.status, body, headers: responseHeaders };
}
