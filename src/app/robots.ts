import type { MetadataRoute } from 'next';
import { getSiteSettings } from '@core/content/settings';
import { siteUrl } from '@core/seo/metadata';

/**
 * robots.txt. While the site is marked hidden in Settings — during build, before
 * launch — everything is disallowed, so a half-finished site is never indexed.
 *
 * Generated per request, for the same reason as the sitemap: the owner toggles
 * visibility in Settings, and that switch has to take effect immediately.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function robots(): Promise<MetadataRoute.Robots> {
  const settings = await getSiteSettings();
  const base = siteUrl();

  if (settings.seo?.noindexSite) {
    return { rules: [{ userAgent: '*', disallow: '/' }] };
  }

  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/api/'] }],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
