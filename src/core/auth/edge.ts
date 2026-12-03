/**
 * What the edge proxy needs to know about signing in, in a module with no
 * imports so it can be loaded there.
 *
 * The session cookie has two names. Which one a deployment uses is decided by
 * `sessionCookieName()` in `./policy`: the `__Host-` form wherever the cookie
 * is `Secure`, the plain one on a plain-http development machine, where a
 * browser refuses the prefix.
 */
export const SESSION_COOKIE_SECURE = '__Host-admin_session';
export const SESSION_COOKIE_PLAIN = 'admin_session';

/** `/admin` and everything under it — not `/admin-tips`, which is a page of the site. */
export function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

/** The one admin address anyone may open: the sign-in screen. */
export function isPublicAdminPath(pathname: string): boolean {
  return pathname === '/admin/login';
}
