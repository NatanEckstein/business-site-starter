import 'server-only';
import { getPublished, getPublishedSingleton } from '@core/content/entries';
import { routableTypes } from '@core/content/registry';
import { SLUG_PATTERN } from '@core/content/schema';
import { safeRedirectPath } from '@core/security/urls';
import { sha256 } from '@core/security/crypto';
import { staticRoutes, staticRouteTitleSetting } from '@site/routes';
import type { SiteSettings } from '@site/settings';
import { resolveSeoText } from './entry';

/**
 * THE GENERATED SHARE IMAGE — which title it draws, and who decides.
 *
 * `/og` draws a title over the brand colour, in the site's font, under the
 * business's name. It used to draw whatever `?title=` said, which made it a
 * machine for producing images in this business's identity, carrying any
 * sentence anyone wanted, served from the business's own domain — "your
 * account is blocked, call…" is one request away from looking official.
 *
 * So the URL names a *page*, never text. The route looks the title up the way
 * the page itself is titled — a published entry's SEO title, a fixed page's
 * title from Site Settings, otherwise the site's default — and nothing in the
 * query string is ever drawn. The only words the image can carry are words the
 * site already publishes; a draft's title cannot be drawn at all, because
 * drafts are not in the content database this reads.
 *
 * A signed title was the other option, and it was rejected: a signature proves
 * the server emitted a title, not that the title came from content. The day a
 * page puts a query parameter into its title — a search page, say — the
 * signature becomes an oracle for exactly the image this closes.
 *
 * `v` changes whenever the title does, so a platform that caches share images
 * by URL fetches the new one after an edit. The route ignores it.
 */

const MAX_TITLE = 120;

/** The share image URL for a page. `path` is null for a page with no title of its own. */
export function shareImageUrl(path: string | null, title: string): string {
  const params = new URLSearchParams();
  if (path) params.set('path', path);
  params.set('v', sha256(title.slice(0, MAX_TITLE)).slice(0, 10));
  return `/og?${params.toString()}`;
}

/** The title `/og` draws for `path`: what that page is published with, else the site's default. */
export async function shareImageTitle(rawPath: string | null | undefined, settings: SiteSettings): Promise<string> {
  const fallback = settings.seo?.defaultTitle || settings.business?.name || '';
  const path = pagePath(rawPath);
  const title = path ? await publishedTitle(path, settings) : '';
  return (title || fallback).slice(0, MAX_TITLE);
}

function pagePath(raw: string | null | undefined): string | null {
  const path = safeRedirectPath((raw ?? '').split(/[?#]/)[0]);
  if (!path) return null;
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}

/** The part of `path` that stands for `[slug]` in `pattern`, when the two match. */
function slugAt(pattern: string, path: string): string | null {
  const [before, after] = pattern.split('[slug]');
  if (before === undefined || after === undefined) return null;
  if (!path.startsWith(before) || !path.endsWith(after)) return null;
  const slug = path.slice(before.length, path.length - after.length);
  return SLUG_PATTERN.test(slug) ? slug : null;
}

/**
 * Mirrors how a request for `path` is routed: a single-page type at its fixed
 * address, then a page that exists as a file (which wins over a pattern, as it
 * does in the router), then a collection's `[slug]` pattern.
 */
async function publishedTitle(path: string, settings: SiteSettings): Promise<string> {
  const types = routableTypes();

  const singleton = types.find((definition) => definition.kind === 'singleton' && definition.route?.pattern === path);
  if (singleton) {
    const entry = await getPublishedSingleton(singleton.name);
    return entry ? resolveSeoText(singleton, entry).title : '';
  }

  if (staticRoutes.includes(path)) {
    const key = Object.hasOwn(staticRouteTitleSetting, path) ? staticRouteTitleSetting[path] : undefined;
    if (key) {
      const value = (settings.staticSeo as unknown as Record<string, unknown> | undefined)?.[key];
      return typeof value === 'string' ? value.trim() : '';
    }
    // A designed page that shows a content entry's text — the accessibility
    // statement shows the `page` entry at its address — is titled by that entry.
  }

  for (const definition of types) {
    if (definition.kind !== 'collection' || !definition.route) continue;
    const slug = slugAt(definition.route.pattern, path);
    if (!slug) continue;
    const entry = await getPublished(definition.name, slug);
    return entry ? resolveSeoText(definition, entry).title : '';
  }
  return '';
}
