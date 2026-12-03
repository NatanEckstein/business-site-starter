import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, hstsPolicy, securityHeaders } from '@core/security/csp';
import { safeInternalPath } from '@core/security/urls';
import { MEDIA_CSP, isMediaPath } from '@core/media/serving';
import { SESSION_COOKIE_PLAIN, SESSION_COOKIE_SECURE, isAdminPath, isPublicAdminPath } from '@core/auth/edge';
import { configuredSiteUrl } from '@core/env/site-url';
import { readAppEnv } from '@core/env/sanitize';

/**
 * Edge proxy (formerly "middleware"): a per-request CSP nonce, the security
 * headers, admin-managed redirects, and a first gate in front of the admin.
 *
 * The environment mode comes only from the trusted APP_ENV variable — never
 * from a header, cookie or query string.
 */

// The same reading `@core/env` makes (`readAppEnv`): the value repaired as a
// hosting panel delivers it, and a production runtime with no APP_ENV is
// production, not a developer machine.
const appEnv = readAppEnv(process.env);
const isProd = appEnv === 'production';
// Production always; a preview deployment when it is served over https. The
// address is SITE_URL, or on Vercel the one Vercel gave this deployment — the
// same rule `@core/env` applies (`@core/env/site-url`).
const hsts = hstsPolicy(appEnv, configuredSiteUrl(process.env));
// `next dev` needs eval() for Fast Refresh. A production build never does, so
// preview and production keep the strict, eval-free policy.
const isDevServer = process.env.NODE_ENV !== 'production';

interface RedirectRule { from: string; to: string; status: number }

let cache: { rules: RedirectRule[]; expires: number } = { rules: [], expires: 0 };
const REDIRECT_TTL_MS = 30_000;

/**
 * Where the rules are fetched from. The configured site, when there is one —
 * SITE_URL, or on Vercel the address Vercel gave this deployment: the
 * request's own host is whatever the caller put in the Host header, and a rule
 * set fetched from there would be cached and applied to every visitor.
 */
function rulesOrigin(req: NextRequest): string {
  const configured = configuredSiteUrl(process.env);
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      /* fall through to the request itself */
    }
  }
  return new URL(req.url).origin;
}

/**
 * How long a page waits for the rules. Every page request passes through here,
 * so a lookup with no ceiling hands the whole site to whatever answers at
 * `SITE_URL`: a host that accepts the connection and never replies — the old
 * server while DNS moves, a firewall that drops instead of refusing — held
 * every page open until the platform killed it. Past the ceiling the page is
 * served with the rules already known, and the next attempt waits a full TTL.
 */
const REDIRECT_LOOKUP_TIMEOUT_MS = 2_500;

/** The lookup in progress, shared: a burst after expiry makes one request, not one each. */
let pending: Promise<RedirectRule[]> | null = null;

async function redirectRules(req: NextRequest): Promise<RedirectRule[]> {
  if (Date.now() < cache.expires) return cache.rules;
  pending ??= loadRedirectRules(req).finally(() => { pending = null; });
  return pending;
}

async function loadRedirectRules(req: NextRequest): Promise<RedirectRule[]> {
  const now = Date.now();
  try {
    const response = await fetch(new URL('/api/redirects', rulesOrigin(req)), {
      headers: { 'x-internal': '1' },
      signal: AbortSignal.timeout(REDIRECT_LOOKUP_TIMEOUT_MS),
    });
    if (response.ok) {
      const body = (await response.json()) as { rules?: unknown };
      cache = { rules: Array.isArray(body.rules) ? (body.rules as RedirectRule[]) : [], expires: now + REDIRECT_TTL_MS };
    } else {
      cache = { rules: cache.rules, expires: now + REDIRECT_TTL_MS };
    }
  } catch {
    // A redirect lookup failure must never take down the request.
    cache = { rules: cache.rules, expires: now + REDIRECT_TTL_MS };
  }
  return cache.rules;
}

function origins(raw: string | undefined): string[] {
  return (raw ?? '').split(/\s+/).map((value) => value.trim()).filter(Boolean).slice(0, 12);
}

function nonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/** The headers every response carries, on the ones this proxy answers itself too. */
function finish<T extends Response>(response: T): T {
  for (const [key, headerValue] of Object.entries(securityHeaders(hsts))) response.headers.set(key, headerValue);
  return response;
}

export default async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (!pathname.startsWith('/api/') && !isAdminPath(pathname)) {
    const rules = await redirectRules(req);
    const rule = rules.find((r) => r.from === pathname);
    // Checked again here rather than trusted from the database: a rule reaches
    // this line from a row, and a row is not a place to keep a security
    // decision. A target that would leave the origin is ignored outright.
    const target = rule ? safeInternalPath(rule.to) : null;
    // A destination that redirects again is a chain at best and a loop at worst,
    // and a 308 loop takes the page off the site for anyone whose browser has
    // cached it. `upsertRedirect` keeps the table free of both; this is what
    // stops a row that predates that rule — or one written by hand — from
    // costing a client their page. Not redirecting is always the safe answer:
    // the request simply carries on to the route.
    if (target && target !== pathname && !rules.some((r) => r.from === target)) {
      // Resolved against the request's own URL, never `SITE_URL`: Next rewrites
      // a redirect to the request's host into a path-only `Location`, so the
      // visitor stays on the address they used — a preview stays a preview.
      return finish(NextResponse.redirect(new URL(target, req.url), rule!.status === 302 ? 302 : 308));
    }
  }

  // No session cookie, no admin screen. This is not the check — a cookie can
  // be expired, revoked or forged, and every admin page verifies the session
  // itself — but a visitor with no cookie at all never reaches a page render,
  // so a screen that forgot its own check still shows a stranger nothing.
  if (isAdminPath(pathname) && !isPublicAdminPath(pathname)
    && !req.cookies.has(SESSION_COOKIE_SECURE) && !req.cookies.has(SESSION_COOKIE_PLAIN)) {
    const login = new URL('/admin/login', req.url);
    const back = `${pathname}${req.nextUrl.search}`;
    if (back !== '/admin') login.searchParams.set('redirectTo', back);
    const response = NextResponse.redirect(login, 307);
    response.headers.set('cache-control', 'no-store, private');
    return finish(response);
  }

  const value = nonce();
  // An uploaded file is not a page of this site and must not be served under
  // this site's policy: it gets a sandbox instead. The route sets the same
  // header, but the one applied here is the one that survives — every response
  // leaving this function has its policy replaced below.
  const mediaResponse = isMediaPath(pathname);
  const csp = mediaResponse ? MEDIA_CSP : buildCsp({
    nonce: value,
    isProd,
    upgradeInsecureRequests: hsts !== 'off',
    allowEval: isDevServer,
    // The dev overlay's own <style> elements cannot carry a nonce. Elements
    // only, and only under `next dev`: style attributes stay refused.
    nextDevTools: isDevServer,
    // Third-party measurement tools need their origins named explicitly. They
    // are a deployment decision, set once per site, and stay out of the CSP
    // entirely when no such tool is configured.
    scriptSrc: origins(process.env.CSP_SCRIPT_SRC_EXTRA),
    connectSrc: origins(process.env.CSP_CONNECT_SRC_EXTRA),
  });

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', value);
  requestHeaders.set('content-security-policy', csp);
  // Server components have no access to the pathname; this is the supported way
  // to give it to them.
  requestHeaders.set('x-pathname', pathname);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('content-security-policy', csp);
  for (const [key, headerValue] of Object.entries(securityHeaders(hsts))) {
    response.headers.set(key, headerValue);
  }
  // The admin must never be cached anywhere. A page of the site whose address
  // merely starts with "admin" (`/admin-tips`) is not the admin.
  if (isAdminPath(pathname)) response.headers.set('cache-control', 'no-store, private');
  return response;
}

/**
 * Every request but Next's own build files and its image optimiser passes
 * here. The exclusions are exact: a prefix such as `fonts/` or an unescaped
 * `favicon.ico` once let `/fonts/anything` and `/faviconXico` reach a page
 * route without this proxy, so without its policy and headers. A static file
 * under `public/` (the webfonts) costs one pass here and gains the headers.
 */
export const config = {
  matcher: ['/((?!_next/static/|_next/image$).*)'],
};
