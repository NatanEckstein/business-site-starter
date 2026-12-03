import { sanitizeEnvValue } from './sanitize';

/**
 * THE SITE'S OWN ADDRESS.
 *
 * `SITE_URL` from the environment always wins. When it is not set and the host
 * is Vercel, the address Vercel gave this deployment stands in for it:
 *
 *   production  VERCEL_PROJECT_PRODUCTION_URL — the project's production
 *               domain (Vercel picks the shortest custom domain, else the
 *               project's vercel.app one);
 *   preview     VERCEL_BRANCH_URL — the fixed address of the Git branch; and
 *               only when there is none (a deployment not made from Git),
 *               VERCEL_URL — this deployment's own address, which changes
 *               with every deployment and is reported as a warning.
 *
 * Anywhere else — `next start` on a server, a container, CI — nothing is
 * guessed: an unset `SITE_URL` is the development default, which production
 * refuses, exactly as before.
 *
 * Which address applies is decided by VERCEL_ENV, the platform's own statement
 * of what this deployment is — never by APP_ENV, and never by anything in a
 * request (Host, X-Forwarded-Host). VERCEL_PROJECT_PRODUCTION_URL is set in
 * preview deployments too, so a preview must never fall through to it.
 *
 * No imports beyond the sanitizer: the edge proxy reads it too.
 */

export type SiteUrlSource = 'explicit' | 'vercel-production' | 'vercel-branch' | 'vercel-deployment' | 'default';

export const DEFAULT_SITE_URL = 'http://localhost:3000';

/** How each source is described in the System screen and `npm run env:check`. */
export const SITE_URL_SOURCE_LABEL: Record<SiteUrlSource, string> = {
  explicit: 'הוגדר במפורש',
  'vercel-production': 'נקבע אוטומטית: כתובת ה-Production של הפרויקט ב-Vercel',
  'vercel-branch': 'נקבע אוטומטית: הכתובת הקבועה של הענף ב-Vercel',
  'vercel-deployment': 'נקבע אוטומטית: הכתובת הזמנית של הפריסה ב-Vercel (משתנה בכל פריסה)',
  default: 'ברירת מחדל של פיתוח',
};

type Source = Record<string, string | undefined>;

// A bare host name as Vercel writes these variables: no scheme, port, path or
// credentials. Anything else is ignored rather than turned into an address.
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOST_NAME = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`);

function hostName(value: string | undefined): string | undefined {
  const candidate = (value ?? '').trim().toLowerCase();
  return HOST_NAME.test(candidate) ? candidate : undefined;
}

export function resolveSiteUrl(source: Source = process.env): { url: string; source: SiteUrlSource } {
  const explicit = sanitizeEnvValue(source.SITE_URL, 'SITE_URL');
  if (explicit) return { url: explicit, source: 'explicit' };

  // VERCEL is "1" exactly when Vercel exposes its system variables to the deployment.
  if (source.VERCEL) {
    if (source.VERCEL_ENV === 'production') {
      const production = hostName(source.VERCEL_PROJECT_PRODUCTION_URL);
      if (production) return { url: `https://${production}`, source: 'vercel-production' };
    } else if (source.VERCEL_ENV === 'preview') {
      const branch = hostName(source.VERCEL_BRANCH_URL);
      if (branch) return { url: `https://${branch}`, source: 'vercel-branch' };
      const deployment = hostName(source.VERCEL_URL);
      if (deployment) return { url: `https://${deployment}`, source: 'vercel-deployment' };
    }
  }
  return { url: DEFAULT_SITE_URL, source: 'default' };
}

/**
 * The address this deployment was configured with or given by its host, or
 * undefined when neither said anything — so a caller can keep its own
 * behaviour for the unset case instead of acting on the development default.
 */
export function configuredSiteUrl(source: Source = process.env): string | undefined {
  const resolved = resolveSiteUrl(source);
  return resolved.source === 'default' ? undefined : resolved.url;
}
