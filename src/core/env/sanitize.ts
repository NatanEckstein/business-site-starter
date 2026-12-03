/**
 * Values pasted into a hosting panel routinely arrive with invisible damage:
 * a trailing newline, wrapping quotes, or the whole `NAME=value` line pasted
 * into a value-only field. `sanitizeEnvValue` repairs those, so "I did set it"
 * and "the server sees it" stop disagreeing.
 *
 * Its own module, with no imports, so the edge proxy reads a value the same way
 * the rest of the application does.
 */
export function sanitizeEnvValue(raw: string | undefined | null, name?: string): string {
  let v = (raw ?? '').trim();
  if (!v) return '';
  if (name && v.startsWith(name)) {
    const rest = v.slice(name.length).trimStart();
    if (rest.startsWith('=')) v = rest.slice(1).trim();
  }
  const quoted =
    v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")));
  if (quoted) v = v.slice(1, -1).trim();
  return v;
}

/**
 * APP_ENV as every part of the application reads it — `@core/env`, the edge
 * proxy and the deployment check: repaired like any pasted value, and
 * `production` when a production runtime left it unset or blank. Read raw, a
 * value pasted as `production` plus a newline was production to the
 * application but not to the proxy (no HSTS, no upgrade-insecure-requests),
 * and a blank one was development to the deployment check but production at
 * run time.
 */
export function readAppEnv(source: Record<string, string | undefined>): string {
  return sanitizeEnvValue(source.APP_ENV, 'APP_ENV') || (source.NODE_ENV === 'production' ? 'production' : 'development');
}
