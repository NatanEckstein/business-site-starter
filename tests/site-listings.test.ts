import { beforeAll, describe, expect, it } from 'vitest';
import { setRequestContext } from './helpers/route-harness';
import path from 'node:path';
import { ensureSchemas } from '@core/db/client';
import { createEntry, publishEntry, unpublishEntry, SYSTEM_ACTOR } from '@core/content/entries';
import { requireContentType } from '@core/content/registry';
import { listingHasContent } from '@core/content/render';
import { uploadMedia } from '@core/media/service';
import { staticRouteListing } from '@site/routes';
import { FIXTURE_SLUGS, fixtureEntry, placeholderPng } from '../scripts/qa/content-fixtures';

/**
 * THIS SITE'S LISTING PAGES.
 *
 * `staticRouteListing` (src/site/routes.ts) promises that a listing page exists
 * only while its type has something published. The engine holds the sitemap
 * and the menus to it (tests/launch-and-sitemap.test.ts, on the reference
 * site); here the site's own page files are held to it, for every listing the
 * site declares: each answers 404 until an entry of its type is published,
 * renders once one is, and answers 404 again once none is. The entries are the
 * browser suite's minimal test content, derived from the site's own types
 * (scripts/qa/content-fixtures.ts).
 */

type PageProps = { params: Promise<Record<string, string>>; searchParams: Promise<Record<string, string>> };

const NOT_FOUND = { digest: expect.stringMatching(/404/) };

beforeAll(async () => {
  await ensureSchemas();
});

/** Renders the page file of a route the way Next.js calls it, as a visitor with no preview. */
async function render(route: string): Promise<unknown> {
  const file = path.join(process.cwd(), 'src/app/(site)', route, 'page.tsx');
  const { default: Page } = (await import(file)) as { default: (props: PageProps) => Promise<unknown> };
  setRequestContext();
  return Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
}

let mediaId: string | null = null;
let serial = 0;

/** Publishes the shortest valid entry of a type, after one of each type a required link of it needs. */
async function publishMinimal(type: string, published: Map<string, string[]>): Promise<void> {
  const definition = requireContentType(type);
  for (const field of definition.fields) {
    if (field.kind === 'relation' && field.required && field.to !== type && !published.get(field.to)?.length) {
      await publishMinimal(field.to, published);
    }
    if ((field.kind === 'media' || field.kind === 'gallery') && field.required && !mediaId) {
      const upload = await uploadMedia({
        buffer: placeholderPng(), originalName: 'listing-check.png', declaredMime: 'image/png', alt: 'תמונת בדיקה',
      }, SYSTEM_ACTOR);
      if (!upload.ok) throw new Error(upload.error);
      mediaId = upload.item.id;
    }
  }
  const entry = fixtureEntry(definition, 'minimal', { mediaId, targets: (to) => published.get(to) ?? [] });
  const created = await createEntry(type, { ...entry, slug: `${FIXTURE_SLUGS.minimal}-${++serial}` }, SYSTEM_ACTOR);
  await publishEntry(created.id, SYSTEM_ACTOR);
  published.set(type, [...(published.get(type) ?? []), created.id]);
}

describe('the listing pages this site declares', () => {
  it('answer 404 until their type has something published, render once it has, and 404 again once it has not', async () => {
    for (const [route, type] of Object.entries(staticRouteListing)) {
      await expect(render(route), route).rejects.toMatchObject(NOT_FOUND);
      expect(await listingHasContent(route), route).toBe(false);

      const published = new Map<string, string[]>();
      await publishMinimal(type, published);
      await expect(render(route), route).resolves.toBeTruthy();
      expect(await listingHasContent(route), route).toBe(true);

      // Linked entries were published first, so they are taken off last.
      for (const id of [...published.values()].flat().reverse()) await unpublishEntry(id, SYSTEM_ACTOR);
      await expect(render(route), route).rejects.toMatchObject(NOT_FOUND);
      expect(await listingHasContent(route), route).toBe(false);
    }
  });
});
