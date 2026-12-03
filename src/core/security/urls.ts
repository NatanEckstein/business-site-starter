/**
 * URL SAFETY — one place that decides whether a value may be used as a
 * navigation target.
 *
 * Every open redirect starts the same way: a route invents its own "does it
 * begin with a slash?" check. A browser resolves `//evil.com`, `/\evil.com`
 * and `\/evil.com` against the *host*, not the path, so `startsWith('/')` is
 * not a same-origin test. These helpers are the only sanctioned answer, and a
 * test fails the build if a route hand-rolls one.
 *
 * No `server-only` import: the same rules are needed by the edge proxy, by the
 * validation that runs inside the admin form, and by the tests. A route handler
 * that redirects uses `localRedirect` (`@core/security/redirect`), which applies
 * them and writes the result as a path-only `Location`.
 */

const MAX_LENGTH = 2000;

/**
 * True when the value carries a character a browser removes before parsing.
 *
 * These matter because the browser strips them *first*: `/<TAB>/evil.com` is a
 * string this code reads as a path and a browser reads as an authority. The
 * answer is to refuse the value, not to clean it — stripping would silently
 * turn one address into a different one, and a path that contains a control
 * character is either an attack or a mistake either way. A space is not in this
 * set: browsers encode it rather than strip it, so a path may legitimately hold
 * one. Tested by code point so the source carries no literal control character.
 */
function hasIgnorableCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * True when resolving the path's dot segments leaves something that names a
 * host. `/.//evil.com` reads as a path, and a browser following it as a link
 * stays on this site — but `new URL()` resolves it to `//evil.com`, and so does
 * Next when it turns a redirect into a path: a stored rule with that target
 * answered `308 Location: http://evil.com`. `%2e` counts as a dot here, as it
 * does to every URL parser.
 */
function resolvesToAnotherHost(path: string): boolean {
  const base = 'http://path.invalid';
  try {
    const url = new URL(path, base);
    return url.origin !== base || url.pathname.startsWith('//');
  } catch {
    return true;
  }
}

/**
 * A path that can only ever address this origin.
 *
 * Accepts `/path`, `/path?query#hash` and a bare `#fragment`. Rejects anything
 * carrying a scheme, an authority or a backslash — including the whitespace and
 * control-character forms a browser normalises back into an authority.
 */
export function safeInternalPath(
  value: string | null | undefined,
  fallback: string | null = null,
): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return fallback;
  if (hasIgnorableCharacter(raw)) return fallback;
  if (raw.includes('\\')) return fallback;
  if (raw.startsWith('#')) return raw.slice(0, MAX_LENGTH);
  if (!raw.startsWith('/')) return fallback;
  // `//host` resolves to a different origin even though it starts with a slash.
  if (raw.startsWith('//')) return fallback;
  if (resolvesToAnotherHost(raw)) return fallback;
  return raw.slice(0, MAX_LENGTH);
}

/** True when `value` is a path that cannot leave this origin. */
export function isSafeInternalPath(value: string | null | undefined): boolean {
  return safeInternalPath(value) !== null;
}

/**
 * A path suitable as the target of a stored redirect rule.
 *
 * Narrower than `safeInternalPath`: a bare `#fragment` is a legitimate link
 * target but a meaningless redirect, so a rule must name a real path.
 */
export function safeRedirectPath(value: string | null | undefined): string | null {
  const path = safeInternalPath(value);
  return path?.startsWith('/') ? path : null;
}
