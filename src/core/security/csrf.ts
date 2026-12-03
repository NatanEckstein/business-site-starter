import 'server-only';
import { headers } from 'next/headers';
import { env } from '@core/env';
import { safeEqual, signFor } from './crypto';

/**
 * Stateless, HMAC-signed CSRF tokens bound to a context string — the admin
 * session id. A token can be issued during a Server Component render without
 * writing a cookie.
 *
 * Public forms do not use this: they carry their own HMAC-signed render token
 * (`@core/forms/service`), which proves the form was displayed *and* how long
 * ago, and they are same-origin checked like everything else.
 *
 * Combined with the same-origin assertion below this protects every mutating
 * request. CORS is never relied on for this.
 */

const DEFAULT_MAX_AGE_MS = 3 * 60 * 60 * 1000;

export const CSRF_HEADER = 'x-csrf-token';

export function issueCsrfToken(binding: string): string {
  const ts = Date.now().toString(36);
  return `${ts}.${signFor('csrf', `${binding}:${ts}`)}`;
}

export function verifyCsrfToken(
  token: string | null | undefined,
  binding: string,
  maxAgeMs: number = DEFAULT_MAX_AGE_MS,
): boolean {
  if (!token) return false;
  const dot = token.indexOf('.');
  if (dot === -1) return false;
  const ts = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const issuedAt = Number.parseInt(ts, 36);
  if (!Number.isFinite(issuedAt)) return false;
  if (Date.now() - issuedAt > maxAgeMs) return false;
  return safeEqual(sig, signFor('csrf', `${binding}:${ts}`));
}

/**
 * Same-origin assertion for mutating requests. A missing Origin *and* Referer
 * is treated as cross-origin, not as "probably fine".
 */
export async function isSameOrigin(): Promise<boolean> {
  const h = await headers();
  const host = h.get('host');
  if (!host) return false;
  const source = h.get('origin') ?? h.get('referer');
  if (!source) return false;
  try {
    const url = new URL(source);
    if (url.host === host) return true;
    // Behind a proxy the forwarded host is the one the browser saw.
    const forwarded = h.get('x-forwarded-host');
    if (forwarded && url.host === forwarded) return true;
    // In production also accept the configured canonical origin.
    return url.origin === new URL(env.SITE_URL).origin;
  } catch {
    return false;
  }
}
