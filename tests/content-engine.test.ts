import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { ensureSchemas, isReadOnlyViolation, publicRead } from '@core/db/client';
import * as pub from '@core/db/schema/public';
import {
  ContentError, createEntry, deleteEntry, entryUsage, getEntry, getPublished, getSingleton, listEntries,
  listPublished, listRedirects, listVersions, publishEntry, reorderEntries, restoreVersion,
  slugFromTitle, unpublishEntry, updateEntry, SYSTEM_ACTOR,
} from '@core/content/entries';
import { saveSettingsGroup } from '@core/content/settings';
import { validateRegistry, getContentType, entryPath, requireContentType } from '@core/content/registry';
// The site this repository ships, not the reference site the engine is
// tested against (`@site/content-types` in this file; vitest.config.ts).
import { contentTypes as siteContentTypes } from '../src/site/content-types';
import { ADMIN_ICON_NAMES } from '@core/admin/icons';
import type { ContentTypeDefinition } from '@core/content/types';

/**
 * The content engine carries the product's core promise: a draft is invisible,
 * publishing is instant, and nothing is ever lost. These are the tests that
 * would catch a regression in any of the three.
 */

const actor = SYSTEM_ACTOR;

beforeAll(async () => {
  await ensureSchemas();
});

async function newPost(slug: string, overrides: Record<string, unknown> = {}) {
  return createEntry(
    'post',
    {
      slug,
      title: `כתבה ${slug}`,
      data: { excerpt: 'תקציר לבדיקה', body: 'גוף הכתבה', cover: null, displayDate: '', relatedService: null, ...overrides },
    },
    actor,
  );
}

describe('registry validation', () => {
  it('accepts the shipped site definitions', () => {
    expect(validateRegistry(siteContentTypes)).toEqual([]);
  });

  it('rejects a reserved field name', () => {
    const bad: ContentTypeDefinition = {
      name: 'broken', kind: 'collection', label: { singular: 'x', plural: 'x' },
      fields: [{ kind: 'text', name: 'status', label: 'x' }],
    };
    expect(validateRegistry([bad]).some((p) => p.message.includes('שמור'))).toBe(true);
  });

  it('rejects a collection route without a slug parameter', () => {
    const bad: ContentTypeDefinition = {
      name: 'broken', kind: 'collection', label: { singular: 'x', plural: 'x' },
      route: { pattern: '/fixed' }, fields: [{ kind: 'text', name: 'a', label: 'x' }],
    };
    expect(validateRegistry([bad]).some((p) => p.message.includes('[slug]'))).toBe(true);
  });

  it('rejects a relation pointing at a type that does not exist', () => {
    const bad: ContentTypeDefinition = {
      name: 'broken', kind: 'collection', label: { singular: 'x', plural: 'x' },
      fields: [{ kind: 'relation', name: 'r', label: 'x', to: 'nope' }],
    };
    expect(validateRegistry([bad]).some((p) => p.message.includes('nope'))).toBe(true);
  });

  it('builds a public path from the route pattern', () => {
    expect(entryPath(requireContentType('service'), 'branding')).toBe('/services/branding');
    expect(entryPath(requireContentType('category'), 'guides')).toBe('/blog/category/guides');
    const routeless: ContentTypeDefinition = { name: 'routeless', kind: 'collection', label: { singular: 'x', plural: 'x' }, fields: [] };
    expect(entryPath(routeless, 'x')).toBeNull();
  });

  it('builds entry paths from the declared pattern', () => {
    expect(entryPath(requireContentType('post'), 'hello')).toBe('/blog/hello');
    expect(entryPath(requireContentType('home'), 'home')).toBe('/');
  });
});

describe('drafts never reach the content database', () => {
  it('keeps a new entry out of public reads until it is published', async () => {
    const entry = await newPost('draft-only');
    expect(entry.status).toBe('draft');
    expect(await getPublished('post', 'draft-only')).toBeNull();

    const rows = await publicRead().select().from(pub.entries);
    expect(rows.some((row) => row.slug === 'draft-only')).toBe(false);
  });

  it('removes the public row again when unpublished', async () => {
    const entry = await newPost('publish-cycle');
    await publishEntry(entry.id, actor);
    expect(await getPublished('post', 'publish-cycle')).not.toBeNull();

    await unpublishEntry(entry.id, actor);
    expect(await getPublished('post', 'publish-cycle')).toBeNull();
    expect((await getEntry(entry.id))?.status).toBe('draft');
  });
});

describe('publishing', () => {
  it('marks the entry published and clears the pending-changes flag', async () => {
    const entry = await newPost('publish-flags');
    const { entry: published } = await publishEntry(entry.id, actor);
    expect(published.status).toBe('published');
    expect(published.hasUnpublishedChanges).toBe(false);
  });

  it('flags an edit made after publishing', async () => {
    const entry = await newPost('publish-then-edit');
    await publishEntry(entry.id, actor);
    const updated = await updateEntry(entry.id, { title: 'שונה', data: { ...entry.data, excerpt: 'חדש' } }, actor);
    expect(updated.hasUnpublishedChanges).toBe(true);
    // The live copy still shows the previously published text.
    expect((await getPublished('post', 'publish-then-edit'))?.title).toBe('כתבה publish-then-edit');
  });

  it('refuses to publish content that fails validation', async () => {
    const entry = await createEntry(
      'post',
      { slug: 'incomplete', title: 'ללא תקציר', data: { excerpt: '', body: 'טקסט' } },
      actor,
      { skipValidation: true },
    );
    await expect(publishEntry(entry.id, actor)).rejects.toThrow(ContentError);
  });
});

describe('slugs', () => {
  it('rejects a duplicate slug inside the same type', async () => {
    await newPost('unique-slug');
    await expect(newPost('unique-slug')).rejects.toThrow(/תפוסה/);
  });

  it('allows the same slug in two different types', async () => {
    await newPost('shared-name');
    const service = await createEntry(
      'service',
      { slug: 'shared-name', title: 'שירות', data: { summary: 'תקציר', includes: [], steps: [] } },
      actor,
    );
    expect(service.slug).toBe('shared-name');
  });

  it('creates a redirect when a published entry changes address', async () => {
    const entry = await newPost('old-address');
    await publishEntry(entry.id, actor);
    await updateEntry(entry.id, { slug: 'new-address', title: entry.title, data: entry.data }, actor);

    const redirects = await listRedirects();
    const rule = redirects.find((r) => r.fromPath === '/blog/old-address');
    expect(rule?.toPath).toBe('/blog/new-address');
  });

  it('falls back to a stable id for a Hebrew-only title', () => {
    expect(slugFromTitle('שיפוצים בירושלים')).toMatch(/^item-[a-z0-9]{8}$/);
    expect(slugFromTitle('Garden Design')).toBe('garden-design');
  });
});

describe('optimistic locking', () => {
  it('refuses a save based on a stale version', async () => {
    const entry = await newPost('locking');
    await updateEntry(entry.id, { title: 'ראשון', data: entry.data }, actor);
    await expect(
      updateEntry(entry.id, { title: 'שני', data: entry.data }, actor, entry.version),
    ).rejects.toThrow(/עודכן במקום אחר/);
  });
});

describe('version history', () => {
  it('snapshots every save and can restore an older one', async () => {
    const entry = await newPost('history');
    await updateEntry(entry.id, { title: 'גרסה ב', data: entry.data }, actor);
    await updateEntry(entry.id, { title: 'גרסה ג', data: entry.data }, actor);

    const versions = await listVersions(entry.id);
    expect(versions.length).toBeGreaterThanOrEqual(2);

    const restored = await restoreVersion(entry.id, versions[versions.length - 1]!.version, actor);
    expect(restored.title).toBe('כתבה history');
  });
});

describe('singletons', () => {
  it('creates itself on first read and cannot be deleted', async () => {
    const home = await getSingleton('home');
    expect(home.slug).toBe('home');
    const again = await getSingleton('home');
    expect(again.id).toBe(home.id);
    await expect(deleteEntry(home.id, actor)).rejects.toThrow(/יחידני/);
  });
});

describe('listing and ordering', () => {
  it('filters by status and counts the total', async () => {
    const all = await listEntries('post', { status: 'all', limit: 100 });
    const drafts = await listEntries('post', { status: 'draft', limit: 100 });
    expect(all.total).toBeGreaterThanOrEqual(drafts.total);
  });

  it('applies a manual order to the published list', async () => {
    const first = await createEntry('service', { slug: 'order-a', title: 'א', data: { summary: 'a', includes: [], steps: [] } }, actor);
    const second = await createEntry('service', { slug: 'order-b', title: 'ב', data: { summary: 'b', includes: [], steps: [] } }, actor);
    await publishEntry(first.id, actor);
    await publishEntry(second.id, actor);

    await reorderEntries('service', [second.id, first.id], actor);
    await publishEntry(second.id, actor);
    await publishEntry(first.id, actor);

    const published = await listPublished('service', { sort: 'sortOrder', dir: 'asc' });
    const ids = published.map((entry) => entry.id);
    expect(ids.indexOf(second.id)).toBeLessThan(ids.indexOf(first.id));
  });
});

describe('deletion', () => {
  it('removes the entry from the site and from the admin list', async () => {
    const entry = await newPost('to-delete');
    await publishEntry(entry.id, actor);
    await deleteEntry(entry.id, actor);

    expect(await getPublished('post', 'to-delete')).toBeNull();
    expect(await getEntry(entry.id)).toBeNull();
  });
});

describe('public read connection', () => {
  async function expectRefused(promise: Promise<unknown>): Promise<void> {
    let thrown: unknown;
    try {
      await promise;
    } catch (error) {
      thrown = error;
    }
    expect(thrown, 'the write should have been refused').toBeDefined();
    expect(isReadOnlyViolation(thrown)).toBe(true);
  }

  it('refuses a raw write statement', async () => {
    await expectRefused(publicRead().run(sql`INSERT INTO settings (key, value, updated_at) VALUES ('x','1',0)`));
  });

  it('refuses a write built through the query builder', async () => {
    await expectRefused(publicRead().insert(pub.settings).values({ key: 'nope', value: '1', updatedAt: new Date() }));
  });

  it('refuses a schema change', async () => {
    await expectRefused(publicRead().run(sql`DROP TABLE entries`));
  });

  it('still allows reads', async () => {
    await expect(publicRead().select().from(pub.entries).limit(1)).resolves.toBeInstanceOf(Array);
  });
});

describe('unknown types', () => {
  it('is reported rather than silently ignored', () => {
    expect(getContentType('does-not-exist')).toBeUndefined();
    expect(() => requireContentType('does-not-exist')).toThrow(/לא מוכר/);
  });
});

/**
 * THE BOUNDARY THAT MAKES THIS A BASE REPOSITORY.
 *
 * `docs/CORE-BOUNDARIES.md` promises the client's designer that everything
 * under `src/site/components` and `src/site/sections` is theirs to redraw,
 * rename or delete. That promise only holds if the engine never depends on
 * those files: an admin that stops compiling because someone trimmed their
 * site's icon set is not an engine.
 *
 * The four contract modules below are the exception, and are deliberate — they
 * are the declarations the engine reads to discover what this site contains.
 */
describe('core boundaries', () => {
  const SITE_CONTRACT = new Set([
    '@site/content-types',
    '@site/forms',
    '@site/settings',
    '@site/routes',
  ]);

  function coreSources(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) out.push(...coreSources(full));
      else if (name.endsWith('.ts') || name.endsWith('.tsx')) out.push(full);
    }
    return out;
  }

  it('never imports a site presentation module', () => {
    const offenders: string[] = [];
    for (const file of coreSources('src/core')) {
      const content = readFileSync(file, 'utf8');
      for (const match of content.matchAll(/from '(@site\/[^']+)'/g)) {
        const specifier = match[1]!;
        if (!SITE_CONTRACT.has(specifier)) offenders.push(`${file} → ${specifier}`);
      }
    }
    expect(
      offenders,
      `src/core may only read the site's declarations (${[...SITE_CONTRACT].join(', ')}):\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('gives the admin its own icons, with a fallback for an unknown name', () => {
    const source = readFileSync('src/core/admin/icons.tsx', 'utf8');
    // Every icon a content type may name has to resolve to something.
    expect(source).toContain('FALLBACK');
    for (const definition of siteContentTypes) {
      if (!definition.icon) continue;
      expect(ADMIN_ICON_NAMES as readonly string[], `content type "${definition.name}" names icon "${definition.icon}"`)
        .toContain(definition.icon);
    }
  });
});


describe('what a delete would affect', () => {
  it('names the places that point at the entry, in words rather than keys', async () => {
    const post = await newPost('usage-target');
    await publishEntry(post.id, actor);
    await saveSettingsGroup(
      'navigation',
      { header: [{ label: 'הכתבה', href: '/blog/usage-target' }], footer: [], ctaLabel: '', ctaHref: '/contact' },
      actor,
    );

    const usage = await entryUsage(post.id);
    expect(usage.settingsGroups).toContain('תפריטים');
    for (const label of usage.settingsGroups) {
      expect(label, `a storage key reached the UI: ${label}`).toMatch(/[\u0590-\u05FF]/);
    }
  });

  it('reports nothing for an entry nobody links to', async () => {
    const post = await newPost('usage-lonely');
    const usage = await entryUsage(post.id);
    expect(usage.linkedEntries).toEqual([]);
    expect(usage.redirects).toEqual([]);
  });
});

describe('ordering is live', () => {
  /**
   * Drag-to-reorder says "the order was saved". Order is not content — nothing
   * new reaches visitors — so it must take effect on the published copies at
   * once, not wait for each entry to be published again one by one.
   */
  it('applies a new order to the published copies immediately', async () => {
    const first = await createEntry('service', { slug: 'order-first', title: 'ראשון', data: { summary: 'א', body: 'א' } }, actor);
    const second = await createEntry('service', { slug: 'order-second', title: 'שני', data: { summary: 'ב', body: 'ב' } }, actor);
    await publishEntry(first.id, actor);
    await publishEntry(second.id, actor);

    await reorderEntries('service', [second.id, first.id, 'ent_not-a-real-id'], actor);

    const live = (await listPublished('service', { sort: 'sortOrder' })).filter((e) => [first.id, second.id].includes(e.id));
    expect(live.map((e) => e.id)).toEqual([second.id, first.id]);
    // Reordering leaves nothing "unpublished": there is no pending change.
    expect((await getEntry(first.id))?.hasUnpublishedChanges).toBe(false);
    expect((await getEntry(second.id))?.hasUnpublishedChanges).toBe(false);
  });
});

describe('relations point at real entries', () => {
  it('refuses a link to an entry that does not exist', async () => {
    await expect(newPost('rel-missing', { relatedService: 'ent_00000000000000000000000000000000' }))
      .rejects.toMatchObject({ code: 'validation_failed', details: { relatedService: expect.stringContaining('לא נמצא') } });
  });

  it('refuses a link to an entry of another type', async () => {
    const other = await newPost('rel-other');
    await expect(newPost('rel-wrong-type', { relatedService: other.id }))
      .rejects.toMatchObject({ code: 'validation_failed', details: { relatedService: expect.stringContaining('שירותים') } });
  });

  it('refuses an id that is not an entry id at all', async () => {
    await expect(newPost('rel-garbage', { relatedService: '../../etc/passwd' }))
      .rejects.toMatchObject({ code: 'validation_failed' });
  });

  it('accepts a link to a live entry of the right type, and refuses to publish once it is deleted', async () => {
    const service = await createEntry('service', { slug: 'rel-target', title: 'שירות', data: { summary: 'א', body: 'א' } }, actor);
    const post = await newPost('rel-ok', { relatedService: service.id });
    expect(post.data.relatedService).toBe(service.id);
    await deleteEntry(service.id, actor);
    await expect(publishEntry(post.id, actor)).rejects.toMatchObject({ code: 'validation_failed' });
  });
});

describe('an entry is created as a draft, whatever the caller says', () => {
  it('ignores any status the input might carry', async () => {
    const entry = await createEntry(
      'page',
      { slug: 'always-draft', title: 'טיוטה', data: { body: 'טקסט' }, ...({ status: 'published' } as object) },
      actor,
    );
    expect(entry.status).toBe('draft');
    expect(await getPublished('page', 'always-draft')).toBeNull();
  });
});
