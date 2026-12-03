/**
 * Query-string readers for admin routes.
 *
 * `Number(url.searchParams.get('limit') ?? 50)` is the obvious way to read a
 * paging parameter, and it turns `?limit=abc` into `NaN` — which SQLite treats
 * as no limit, and `Math.min` passes straight through. Every route reads its
 * numbers here instead, so a malformed value means the default, never a full
 * table scan or an empty page.
 */

export interface IntParamOptions {
  fallback: number;
  min?: number;
  max: number;
}

export function intParam(url: URL, name: string, options: IntParamOptions): number {
  const raw = url.searchParams.get(name);
  const min = options.min ?? 0;
  if (raw === null || raw.trim() === '') return options.fallback;
  const value = Number(raw);
  if (!Number.isInteger(value)) return options.fallback;
  return Math.min(Math.max(value, min), options.max);
}

/** A trimmed string parameter, bounded in length, or undefined when absent or empty. */
export function stringParam(url: URL, name: string, maxLength = 200): string | undefined {
  const raw = url.searchParams.get(name)?.trim();
  return raw ? raw.slice(0, maxLength) : undefined;
}

/** One of a fixed set of values, or the fallback. */
export function enumParam<T extends string>(url: URL, name: string, allowed: readonly T[], fallback: T): T {
  const raw = url.searchParams.get(name);
  return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/**
 * One value from a page's `searchParams`, which holds an array when a name is
 * repeated (`?code=a&code=b`). Code that expects a string gets the first one —
 * a string method called on the array would otherwise turn a crafted URL into
 * a server error.
 */
export function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
