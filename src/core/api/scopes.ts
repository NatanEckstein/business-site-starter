/**
 * PERMISSION SCOPES.
 *
 * Every admin API route declares what it needs (`withAdmin({ scope: … })`).
 * In this template every signed-in admin holds every scope — there are no
 * roles — so the declarations are a map of what each route touches, and the
 * single place to hook in roles or machine keys later without editing every
 * route. Check with `hasScope`, which applies the small hierarchy below.
 */
export const SCOPES = [
  'site:read',
  'content:read',
  'content:create',
  'content:edit',
  'content:delete',
  'content:write',
  'content:publish',
  'seo:read',
  'seo:write',
  'seo:settings',
  'media:read',
  'media:write',
  'submissions:read',
  'submissions:write',
  'settings:read',
  'settings:write',
  'export:read',
  'system:read',
] as const;

export type Scope = (typeof SCOPES)[number];

export const ALL_SCOPES: Scope[] = [...SCOPES];

/**
 * What each broad scope covers. One level deep on purpose: `content:write`
 * allows creating, editing and deleting, including an entry's SEO fields;
 * `settings:write` covers the SEO settings groups.
 */
export const SCOPE_IMPLIES: Partial<Record<Scope, readonly Scope[]>> = {
  'content:write': ['content:create', 'content:edit', 'content:delete', 'seo:write'],
  'settings:write': ['seo:settings'],
};

export function isScope(value: string): value is Scope {
  return (SCOPES as readonly string[]).includes(value);
}

/** Every scope a grant carries, including the ones its broad scopes imply. */
export function expandScopes(granted: readonly string[]): Set<Scope> {
  const out = new Set<Scope>();
  for (const value of granted) {
    if (!isScope(value)) continue;
    out.add(value);
    for (const implied of SCOPE_IMPLIES[value] ?? []) out.add(implied);
  }
  return out;
}

/** The only sanctioned way to ask "may this grant do that?". */
export function hasScope(granted: readonly string[], required: Scope): boolean {
  return expandScopes(granted).has(required);
}

/** The required scopes a grant does not cover, in the order they were asked for. */
export function missingScopes(granted: readonly string[], required: readonly Scope[]): Scope[] {
  const effective = expandScopes(granted);
  return required.filter((scope) => !effective.has(scope));
}
