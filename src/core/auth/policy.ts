import { env } from '@core/env';
import { SESSION_COOKIE_PLAIN, SESSION_COOKIE_SECURE } from './edge';

/**
 * Login policy — the single source of truth, evaluated on the server only.
 *
 *   development / preview : Google sign-in  +  password (when a hash is set)
 *   production            : Google sign-in ONLY
 *
 * The mode comes from the trusted APP_ENV variable. It is never read from a
 * URL, header, cookie or anything else the client can influence, so a password
 * form cannot be conjured into existence in production.
 */

/**
 * Whether the admin's cookies are marked `Secure`: always in production, and on
 * any other deployment whose canonical address is https. Preview is a real site
 * on the internet — and the one where password login is switched on — so a
 * session cookie there must not travel over plain http either.
 */
export function secureCookies(): boolean {
  return env.isProd || env.SITE_URL.startsWith('https://');
}

/**
 * The session cookie's name. With the `__Host-` prefix the browser itself
 * guarantees the cookie came from this host, over https, for the whole site —
 * so a sibling subdomain cannot plant or overwrite one. A browser refuses the
 * prefix without `Secure`, so a plain-http development machine keeps the bare
 * name.
 */
export function sessionCookieName(): string {
  return secureCookies() ? SESSION_COOKIE_SECURE : SESSION_COOKIE_PLAIN;
}
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 45 * 60 * 1000;

export function isPasswordLoginEnabled(): boolean {
  return env.passwordLoginEnabled;
}

export function isAuthorizedAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return env.adminEmails.includes(email.trim().toLowerCase());
}
