import { NextResponse } from 'next/server';
import { safeRedirectPath } from './urls';

/**
 * REDIRECTS THAT STAY WHERE THE BROWSER IS.
 *
 * Every redirect a route handler sends to a browser goes through `localRedirect`.
 * Its `Location` is a path and nothing else, so the browser resolves it against
 * the address it actually used — the only origin that holds this browser's
 * session cookie. No host is ever written into the header, which is why none of
 * the inputs a host could come from matter: not `req.url` (which `next start`
 * builds from the interface it bound to), not a forwarded header (which the
 * caller wrote), and not `SITE_URL`.
 *
 * `SITE_URL` used to be the base, and that broke every deployment reached at an
 * address other than the canonical one — a Vercel preview always is: the
 * deployment URL, the branch alias and `SITE_URL` are three different hosts, and
 * an unset `SITE_URL` is `http://localhost:3000`. A form posted to this origin
 * and answered with a redirect to another one is refused by the CSP's
 * `form-action 'self'` (Chrome and Safari check the redirect target too), so
 * signing in and signing out did nothing at all; and had the browser followed,
 * it would have landed on a host without the cookie it had just been given.
 *
 * Targets are checked by `safeRedirectPath`: anything that is not a plain path
 * on this origin — `//evil.com`, `/\evil.com`, a scheme, a control character —
 * becomes the fallback.
 */
export type RedirectStatus = 302 | 303 | 307 | 308;

export interface LocalRedirectOptions {
  /** 303 after a form POST, so the browser follows with a GET; 307 otherwise. */
  status?: RedirectStatus;
  /** Where to go when `target` is not a safe path. Itself checked. */
  fallback?: string;
  headers?: HeadersInit;
}

/**
 * A safe path in the form a header can carry: percent-encoded (a header is
 * Latin-1, and a Hebrew slug is not) and with its dot segments resolved.
 *
 * Resolving can create the very thing the path check refused — `/.//evil.com`
 * becomes `//evil.com`, which a browser reads as another host — so the result
 * is checked again rather than trusted.
 */
function headerPath(value: string | null | undefined): string | null {
  const path = safeRedirectPath(value);
  if (!path) return null;
  const base = 'http://redirect.invalid';
  let url: URL;
  try {
    url = new URL(path, base);
  } catch {
    return null;
  }
  if (url.origin !== base) return null;
  const encoded = `${url.pathname}${url.search}${url.hash}`;
  return encoded.startsWith('/') && !encoded.startsWith('//') ? encoded : null;
}

/** The path a redirect will name: `target` when it is safe, else the fallback, else `/`. */
export function localRedirectPath(target: string | null | undefined, fallback = '/'): string {
  return headerPath(target) ?? headerPath(fallback) ?? '/';
}

/**
 * Where to send someone after they sign in: a page of the admin, or the admin
 * itself. Judged on the resolved path, so `/admin/../` cannot step outside it.
 * Never the login screen: a signed-in visitor is sent on from there, and it
 * would send them back.
 */
export function adminReturnPath(value: string | null | undefined): string {
  const path = localRedirectPath(value, '/admin');
  const pathname = path.split(/[?#]/)[0]!;
  if (pathname === '/admin/login' || pathname.startsWith('/admin/login/')) return '/admin';
  return pathname === '/admin' || pathname.startsWith('/admin/') ? path : '/admin';
}

export function localRedirect(target: string | null | undefined, options: LocalRedirectOptions = {}): NextResponse {
  const response = new NextResponse(null, { status: options.status ?? 307, headers: options.headers });
  response.headers.set('location', localRedirectPath(target, options.fallback));
  return response;
}
