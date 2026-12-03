import 'server-only';
import { cache } from 'react';
import { draftMode } from 'next/headers';
import { getSession } from '@core/auth/session';
import { isAuthorizedAdminEmail } from '@core/auth/policy';
import { getEntry, getEntryBySlug, getPublished, getPublishedSingleton, getSingleton, listPublished, listEntries, resolveRelation } from './entries';
import { staticRouteListing } from '@site/routes';
import type { PublishedEntry } from './types';
import type { PublicListParams } from './entries';

/**
 * READ HELPERS FOR PUBLIC PAGES.
 *
 * Normally these read the content database, which contains only published
 * entries. When an admin has opened a preview, Next's draft-mode cookie is
 * present and the same page renders from the working copy instead — so the
 * preview is the real page, not an approximation of it.
 *
 * Draft mode alone is not a permission. Next's cookie holds one value per
 * build — the same for every admin who ever opened a preview — and it lives
 * until the browser closes, sign-out or not. It was enough by itself: after
 * signing out, and in a browser that had never signed in but held a copy of
 * it, unpublished drafts were served. So a draft is shown only while the same
 * browser also holds a live admin session; otherwise the page is what every
 * visitor sees.
 */

const previewing = cache(async (): Promise<boolean> => {
  try {
    if (!(await draftMode()).isEnabled) return false;
  } catch {
    // Outside a request (a script, a test) there is no draft mode.
    return false;
  }
  const session = await getSession().catch(() => null);
  return Boolean(session && isAuthorizedAdminEmail(session.adminEmail));
});

function asPublished(entry: Awaited<ReturnType<typeof getEntryBySlug>>): PublishedEntry | null {
  if (!entry) return null;
  return {
    id: entry.id, type: entry.type, slug: entry.slug, title: entry.title,
    data: entry.data, seo: entry.seo, sortOrder: entry.sortOrder, featured: entry.featured,
    publishedAt: entry.publishedAt ?? entry.updatedAt,
    updatedAt: entry.updatedAt,
  };
}

export async function readEntry(type: string, slug: string): Promise<PublishedEntry | null> {
  if (await previewing()) return asPublished(await getEntryBySlug(type, slug));
  return getPublished(type, slug);
}

export async function readSingleton(type: string): Promise<PublishedEntry | null> {
  if (await previewing()) return asPublished(await getSingleton(type));
  return getPublishedSingleton(type);
}

export async function readList(type: string, params: PublicListParams = {}): Promise<PublishedEntry[]> {
  if (await previewing()) {
    const { entries } = await listEntries(type, {
      status: 'all',
      limit: params.limit,
      offset: params.offset,
      featured: params.featured,
      sort: params.sort === 'publishedAt' ? 'publishedAt' : params.sort,
      dir: params.dir,
    });
    return entries.map((entry) => asPublished(entry)!).filter(Boolean);
  }
  return listPublished(type, params);
}

export { previewing as isPreviewing };


/** Read an entire public collection in stable pages, including while previewing drafts. */
export async function readAll(
  type: string,
  params: Omit<PublicListParams, 'limit' | 'offset'> = {},
): Promise<PublishedEntry[]> {
  const entries: PublishedEntry[] = [];
  const pageSize = 200;
  for (let offset = 0; ; offset += pageSize) {
    const page = await readList(type, { ...params, limit: pageSize, offset });
    entries.push(...page);
    if (page.length < pageSize) break;
  }
  return entries;
}

function relationIds(value: unknown): string[] {
  const ids = Array.isArray(value) ? value : value ? [value] : [];
  return ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
}

/**
 * The entries a relation field points at, in the order they were chosen.
 *
 * Published pages get the published targets. While previewing, the targets
 * come from the working copy too — otherwise a draft that changed its
 * categories would preview with the old ones, or with none.
 */
export async function readRelation(entry: PublishedEntry, field: string): Promise<PublishedEntry[]> {
  if (!(await previewing())) return resolveRelation(entry, field);
  const found = await Promise.all(relationIds(entry.data[field]).map((id) => getEntry(id)));
  return found.map((item) => asPublished(item)).filter((item): item is PublishedEntry => Boolean(item));
}

/** Entries of `type` whose relation `field` points at `targetId` — e.g. the posts in a category. */
export async function readReferencing(type: string, field: string, targetId: string): Promise<PublishedEntry[]> {
  const all = await readAll(type);
  return all.filter((entry) => relationIds(entry.data[field]).includes(targetId));
}

/**
 * Whether a listing page has anything to list.
 *
 * A path named in `staticRouteListing` (`src/site/routes.ts`) exists only once
 * its content type has a published entry: the page answers 404, the sitemap
 * leaves it out and `visibleLinks()` drops links to it. Any other path is
 * always available.
 */
export async function listingHasContent(path: string): Promise<boolean> {
  const type = Object.hasOwn(staticRouteListing, path) ? staticRouteListing[path] : undefined;
  if (!type) return true;
  return (await readList(type, { limit: 1 })).length > 0;
}

/** Navigation items without the ones that lead to an empty listing page. */
export async function visibleLinks<T extends { href: string }>(items: readonly T[]): Promise<T[]> {
  const keep = await Promise.all(items.map((item) => listingHasContent(item.href.split(/[?#]/)[0] || item.href)));
  return items.filter((_, index) => keep[index]);
}
