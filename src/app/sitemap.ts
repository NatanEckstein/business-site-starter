import type { MetadataRoute } from 'next';
import { allPublishedRoutes } from '@core/content/entries';
import { getSiteSettings } from '@core/content/settings';
import { listingHasContent } from '@core/content/render';
import { staticRoutes, excludedFromSitemap, staticRouteNoindexSetting } from '@site/routes';
import { siteUrl } from '@core/seo/metadata';

/**
 * sitemap.xml — every published, indexable page.
 *
 * Built from the content registry, so a new content type with a `route` is
 * included automatically. Entries marked noindex, paths listed in
 * `excludedFromSitemap` and listing pages with nothing published yet
 * (`staticRouteListing`) are left out; the whole file is empty when the site
 * is still hidden from search in Settings.
 *
 * Generated per request, never at build time. Publishing must not require a
 * redeploy, and a sitemap frozen into the build would list only the pages that
 * existed the day the site was deployed.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const settings = await getSiteSettings();
  if (settings.seo?.noindexSite) return [];

  const base = siteUrl();
  const now = new Date();
  const seen = new Set<string>();
  const items: MetadataRoute.Sitemap = [];

  for (const path of staticRoutes) {
    if (excludedFromSitemap.includes(path) || seen.has(path)) continue;
    const noindexKey = staticRouteNoindexSetting[path];
    if (noindexKey && settings.staticSeo?.[noindexKey]) continue;
    if (!(await listingHasContent(path))) continue;
    seen.add(path);
    items.push({
      url: `${base}${path === '/' ? '' : path}`,
      lastModified: now,
      changeFrequency: path === '/' ? 'weekly' : 'monthly',
      priority: path === '/' ? 1 : 0.7,
    });
  }

  for (const entry of await allPublishedRoutes()) {
    if (excludedFromSitemap.includes(entry.path) || seen.has(entry.path)) continue;
    seen.add(entry.path);
    items.push({
      url: `${base}${entry.path === '/' ? '' : entry.path}`,
      lastModified: new Date(entry.updatedAt),
      changeFrequency: (entry.changeFrequency as 'weekly') ?? 'monthly',
      priority: entry.priority ?? 0.6,
    });
  }

  return items;
}
