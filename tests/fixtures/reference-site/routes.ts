/**
 * TEST FIXTURE: THE REFERENCE SITE, not the site this repository builds.
 *
 * The engine's tests (the `engine` project in vitest.config.ts) read this
 * file as `@site/routes`. It is a frozen copy of the template's example
 * `src/site/routes.ts`, so the engine's guarantees stay tested against a model
 * that does not move when a site renames, removes or changes its own content
 * types, routes, settings or forms. To build or change a site, edit
 * `src/site/`, never this. Change this only together with the engine tests
 * that rely on it. The comments below are the example's own.
 */
/**
 * Routes that exist as files rather than as content entries.
 *
 * The sitemap combines this list with every published, routable content entry.
 * Add a path here when you create a designed page that is not backed by a
 * routable content type; remove one when you delete a page.
 */
export const staticRoutes: string[] = [
  '/',
  '/services',
  '/blog',
  '/blog/category',
  '/contact',
  // Always present: built from Settings → נגישות, with the `page` entry of the
  // same address as its text when one exists. The toolbar and footer link here.
  '/accessibility',
];

/**
 * Listing pages that exist only while their content type has something
 * published. Until the first service is published, `/services` answers 404,
 * is left out of the sitemap, and menu links to it are hidden
 * (`listingHasContent()` / `visibleLinks()` in `@core/content/render`).
 */
export const staticRouteListing: Record<string, string> = {
  '/services': 'service',
  '/blog': 'post',
  '/blog/category': 'category',
};

/** Paths that exist but must stay out of the sitemap. */
export const excludedFromSitemap: string[] = ['/search', '/thank-you'];

/**
 * Static routes whose "hide from search" switch lives in Site Settings. The
 * page reads the switch for its robots tag; the sitemap reads it here, so a
 * page hidden from Google is not at the same time offered to Google.
 */
export const staticRouteNoindexSetting: Record<string, 'servicesNoindex' | 'blogNoindex'> = {
  '/services': 'servicesNoindex',
  '/blog': 'blogNoindex',
};

/**
 * Static routes whose title lives in Site Settings. The page passes the value
 * to its metadata; the generated share image (`/og`) reads it here, because the
 * image is drawn from what the site publishes and never from text in its URL.
 * A static page not listed here shares the site's default card — list a new
 * page when its title comes from a settings field.
 */
export const staticRouteTitleSetting: Record<string, 'servicesTitle' | 'blogTitle'> = {
  '/services': 'servicesTitle',
  '/blog': 'blogTitle',
};
