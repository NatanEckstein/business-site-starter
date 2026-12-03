import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas, publicWrite } from '@core/db/client';
import { resetEnvCache } from '@core/env';
import * as admin from '@core/db/schema/admin';
import * as pub from '@core/db/schema/public';
import {
  createEntry, deleteEntry, getEntry, getEntryBySlug, getPublished, listRedirects, listVersions, publishEntry,
  restoreDeletedEntry, unpublishEntry, updateEntry, SYSTEM_ACTOR, type Actor,
} from '@core/content/entries';
import { getAdminSettings, saveSettingsGroup } from '@core/content/settings';
import { runMaintenance } from '@core/jobs/maintenance';
import {
  applyContent, checkContent, checkReport, decide, executePlan, planContent, readRuns, runReport, toMarkdown, toText,
  undoRun, CONTENT_ACTOR, SyncError, type ApplyOptions, type RunResult,
} from '@core/content/sync';
import { localFilesReachSite, type PlanItem } from '@core/content/sync/plan';
import { acquireLock, LOCK_KEY, LOCK_LEASE_MS, releaseLock } from '@core/content/sync/runs';
import { defineContent, mediaFile, mergeContent, ref, type SiteContent } from '@core/content/sync/declare';
import { guardContentArgs, parseContentArgs } from '../scripts/content';

/**
 * CONTENT FROM CODE.
 *
 * The promise: content declared in code can be loaded again and again for
 * the life of a site, and what the owner did in the admin — edited, created,
 * deleted, unpublished — is never overwritten by accident, while a deliberate
 * overwrite (force, with the plan a check showed) always works and can be
 * undone. Every mode, every protection and every way back is exercised here
 * against real SQLite databases.
 */

const OWNER: Actor = { id: 'owner@example.com', type: 'admin' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

beforeAll(async () => {
  await ensureSchemas();
});

beforeEach(async () => {
  for (const table of [admin.entries, admin.entryVersions, admin.entryRelations, admin.settings, admin.media, admin.auditLog]) await adminDb().delete(table);
  for (const table of [pub.entries, pub.entryRelations, pub.settings, pub.media, pub.redirects]) await publicWrite().delete(table);
});

const service = (slug: string, title: string, summary = 'מה השירות נותן ללקוח.', extra: Record<string, unknown> = {}) => ({
  slug, title, data: { summary, body: `גוף העמוד של ${title}.`, ...extra },
});

function content(services: ReturnType<typeof service>[], more: SiteContent = {}): SiteContent {
  return mergeContent({ entries: { service: services } }, more);
}

async function run(declared: SiteContent, options: Partial<ApplyOptions> & { mode: ApplyOptions['mode'] }): Promise<RunResult> {
  return applyContent(declared, { environment: 'development', ...options });
}

function outcome(result: RunResult, key: string): string | undefined {
  return result.items.find((item) => item.key === key)?.outcome;
}

async function serviceBySlug(slug: string) {
  return getEntryBySlug('service', slug);
}

describe('check', () => {
  it('writes nothing, and says what each mode would do', async () => {
    const declared = content([service('plumbing', 'אינסטלציה')], { settings: { business: { name: 'אינסטלציה ירושלים' } } });
    const check = await checkContent(declared, { environment: 'development' });
    expect(check.plan.items.map((item) => [item.key, item.state])).toEqual([['service/plumbing', 'missing'], ['settings.business', 'missing']]);
    expect(check.update.find((d) => d.item.key === 'service/plumbing')?.outcome).toBe('create');
    expect(await serviceBySlug('plumbing')).toBeNull();
    expect(await adminDb().select().from(admin.settings)).toEqual([]);
    const text = toText(checkReport(check));
    expect(text).toContain('לא נכתב דבר');
    expect(text).toContain(check.plan.id);
    expect(toMarkdown(checkReport(check))).toContain('dir="rtl"');
  });

  it('gives the same plan id for the same state, and another once anything changes', async () => {
    const declared = content([service('plumbing', 'אינסטלציה')]);
    await run(declared, { mode: 'add' });
    const first = (await planContent(declared, { environment: 'development' })).id;
    expect((await planContent(declared, { environment: 'development' })).id).toBe(first);
    const entry = (await serviceBySlug('plumbing'))!;
    await updateEntry(entry.id, { title: 'שונה', data: entry.data }, OWNER);
    expect((await planContent(declared, { environment: 'development' })).id).not.toBe(first);
    expect((await planContent(content([service('plumbing', 'אחר')]), { environment: 'development' })).id).not.toBe(first);
  });
});

describe('add', () => {
  it('creates what is missing, as declared, and a second run changes nothing', async () => {
    const declared = mergeContent(content([service('plumbing', 'אינסטלציה')]), {
      entries: {
        page: [{ slug: 'privacy', title: 'פרטיות', status: 'draft', data: { body: 'טיוטה' } }],
        home: { title: 'דף הבית', data: { heroTitle: 'כותרת' } },
      },
      settings: { navigation: { header: [{ label: 'שירותים', href: '/services' }] } },
    });
    const result = await run(declared, { mode: 'add' });
    expect(result.status).toBe('ok');
    expect(outcome(result, 'service/plumbing')).toBe('created');
    expect(await getPublished('service', 'plumbing')).not.toBeNull();
    expect((await getEntryBySlug('page', 'privacy'))?.status).toBe('draft');
    expect(await getPublished('page', 'privacy')).toBeNull();
    expect((await getPublished('home', 'home'))?.data.heroTitle).toBe('כותרת');
    expect((await getAdminSettings()).navigation.header).toEqual([{ label: 'שירותים', href: '/services' }]);
    const entry = (await serviceBySlug('plumbing'))!;
    expect(entry.version).toBe(1);

    const again = await run(declared, { mode: 'add' });
    expect(again.runId).toBeNull();
    expect(again.items.every((item) => item.outcome === 'unchanged')).toBe(true);
    expect((await serviceBySlug('plumbing'))!.version).toBe(1);
  });

  it('fills a single page that holds only the defaults it was created with', async () => {
    const { getSingleton } = await import('@core/content/entries');
    const scaffold = await getSingleton('home');
    const result = await run({ entries: { home: { title: 'דף הבית', data: { heroTitle: 'כותרת מהקוד' } } } }, { mode: 'add' });
    expect(outcome(result, 'home')).toBe('created');
    expect((await getEntry(scaffold.id))?.data.heroTitle).toBe('כותרת מהקוד');
  });

  it('leaves an entry that exists and differs alone', async () => {
    await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add' });
    const result = await run(content([service('plumbing', 'כותרת חדשה')]), { mode: 'add' });
    expect(outcome(result, 'service/plumbing')).toBe('exists');
    expect((await serviceBySlug('plumbing'))?.title).toBe('אינסטלציה');
  });
});

describe('update: content nobody changed in the admin follows the code', () => {
  it('updates an entry the code created, keeping the old version in its history', async () => {
    await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add' });
    const result = await run(content([service('plumbing', 'אינסטלציה', 'תקציר חדש')]), { mode: 'update' });
    expect(outcome(result, 'service/plumbing')).toBe('updated');
    const entry = (await serviceBySlug('plumbing'))!;
    expect(entry.data.summary).toBe('תקציר חדש');
    expect((await getPublished('service', 'plumbing'))?.data.summary).toBe('תקציר חדש');
    const history = await listVersions(entry.id);
    expect(history[0]?.editedBy).toBe(CONTENT_ACTOR.id);
    expect(history[0]?.snapshot.data.summary).toBe('מה השירות נותן ללקוח.');
  });

  it('is not stopped by the owner publishing, unpublishing-and-republishing or saving without a change', async () => {
    await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add', publish: 'draft' });
    const entry = (await serviceBySlug('plumbing'))!;
    await publishEntry(entry.id, OWNER);
    await updateEntry(entry.id, { slug: entry.slug, title: entry.title, data: entry.data, seo: entry.seo, featured: entry.featured }, OWNER);
    const result = await run(content([service('plumbing', 'אינסטלציה', 'חדש')]), { mode: 'update' });
    expect(outcome(result, 'service/plumbing')).toBe('updated');
  });

  it('treats content written by the system actor before this mechanism existed as the code\'s', async () => {
    const legacy = await createEntry('service', { slug: 'legacy', title: 'ישן', data: { summary: 'ישן', body: 'ישן' } }, SYSTEM_ACTOR);
    await updateEntry(legacy.id, { title: 'ישן', data: { summary: 'עודכן ע"י seed ישן', body: 'ישן' } }, SYSTEM_ACTOR);
    const result = await run(content([service('legacy', 'ישן', 'מהקוד')]), { mode: 'update' });
    expect(outcome(result, 'service/legacy')).toBe('updated');
  });
});

describe('protection: what the owner did in the admin', () => {
  it('protects an entry edited in the admin; force with the plan overwrites it, and the owner\'s version stays', async () => {
    await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add' });
    const entry = (await serviceBySlug('plumbing'))!;
    await updateEntry(entry.id, { title: 'הכותרת של הבעלים', data: entry.data }, OWNER);

    const declared = content([service('plumbing', 'כותרת מהקוד')]);
    const result = await run(declared, { mode: 'update' });
    expect(outcome(result, 'service/plumbing')).toBe('protected');
    expect(result.items[0]?.reason).toContain(OWNER.id);
    expect((await serviceBySlug('plumbing'))?.title).toBe('הכותרת של הבעלים');

    // Outside development, force needs the plan a check showed.
    await expect(applyContent(declared, { environment: 'preview', mode: 'update', force: true })).rejects.toThrow(SyncError);
    const check = await checkContent(declared, { environment: 'preview' });
    const forced = await applyContent(declared, { environment: 'preview', mode: 'update', force: true, expectPlan: check.plan.id });
    expect(outcome(forced, 'service/plumbing')).toBe('updated');
    expect(forced.items[0]?.forced).toBe(true);
    expect(toText(runReport(forced))).toContain('בעקיפת ההגנה');
    const after = (await serviceBySlug('plumbing'))!;
    expect(after.title).toBe('כותרת מהקוד');
    expect((await listVersions(after.id)).some((v) => v.snapshot.title === 'הכותרת של הבעלים' && v.editedBy === CONTENT_ACTOR.id)).toBe(true);

    // Overwritten deliberately, it belongs to the code again until the next edit in the admin.
    const next = await run(content([service('plumbing', 'כותרת מהקוד', 'שינוי נוסף')]), { mode: 'update' });
    expect(outcome(next, 'service/plumbing')).toBe('updated');
  });

  it('protects an entry created in the admin', async () => {
    await createEntry('service', { slug: 'owners', title: 'של הבעלים', data: { summary: 'א', body: 'ב' } }, OWNER);
    const result = await run(content([service('owners', 'מהקוד')]), { mode: 'update' });
    expect(outcome(result, 'service/owners')).toBe('protected');
    expect(result.items[0]?.reason).toContain('נוצר בממשק');
  });

  it('does not bring back an entry deleted in the admin; force does, under the same id', async () => {
    await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add' });
    const entry = (await serviceBySlug('plumbing'))!;
    await deleteEntry(entry.id, OWNER);
    for (const mode of ['add', 'update', 'replace'] as const) {
      const result = await run(content([service('plumbing', 'אינסטלציה')]), { mode });
      expect(outcome(result, 'service/plumbing')).toBe('deleted-in-admin');
    }
    expect(await serviceBySlug('plumbing')).toBeNull();
    const forced = await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add', force: true });
    expect(outcome(forced, 'service/plumbing')).toBe('recreated');
    expect((await serviceBySlug('plumbing'))?.id).toBe(entry.id);
    expect(await getPublished('service', 'plumbing')).not.toBeNull();
  });

  it('does not put back on the site an entry the owner took off it, unless forced', async () => {
    await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add' });
    const entry = (await serviceBySlug('plumbing'))!;
    await unpublishEntry(entry.id, OWNER);
    const result = await run(content([service('plumbing', 'אינסטלציה', 'חדש')]), { mode: 'update' });
    expect(outcome(result, 'service/plumbing')).toBe('updated');
    expect(result.items[0]?.published).toBe(false);
    expect(await getPublished('service', 'plumbing')).toBeNull();
    const forced = await run(content([service('plumbing', 'אינסטלציה', 'חדש')]), { mode: 'update', force: true });
    expect(outcome(forced, 'service/plumbing')).toBe('published');
    expect(await getPublished('service', 'plumbing')).not.toBeNull();
  });

  it('finds an entry the owner renamed by its history instead of creating a second one', async () => {
    await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add' });
    const entry = (await serviceBySlug('plumbing'))!;
    await updateEntry(entry.id, { slug: 'plumbing-jerusalem', title: entry.title, data: entry.data }, OWNER);
    const result = await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'update' });
    expect(outcome(result, 'service/plumbing')).toBe('protected');
    expect(await serviceBySlug('plumbing')).toBeNull();
    const rows = await adminDb().select().from(admin.entries).where(eq(admin.entries.type, 'service'));
    expect(rows).toHaveLength(1);
  });

  it('keeps the evidence it relies on through scheduled maintenance', async () => {
    await run(content([service('plumbing', 'אינסטלציה')]), { mode: 'add' });
    const entry = (await serviceBySlug('plumbing'))!;
    await updateEntry(entry.id, { title: 'של הבעלים', data: entry.data }, OWNER);
    // Even with the audit log gone, the version history still says who changed it.
    await adminDb().delete(admin.auditLog);
    await runMaintenance({ source: 'external' });
    const result = await run(content([service('plumbing', 'מהקוד')]), { mode: 'update' });
    expect(outcome(result, 'service/plumbing')).toBe('protected');
  });
});

describe('replace: the code\'s scope, removals included', () => {
  it('removes what the code dropped, leaves what the owner made, and touches only managed types', async () => {
    await run(content([service('a', 'א'), service('b', 'ב')]), { mode: 'add' });
    await createEntry('service', { slug: 'owners', title: 'של הבעלים', data: { summary: 'א', body: 'ב' } }, OWNER);
    const post = await createEntry('post', { slug: 'owner-post', title: 'כתבה', data: { excerpt: 'א', body: 'ב' } }, OWNER);

    const update = await run(content([service('a', 'א')]), { mode: 'update' });
    expect(outcome(update, 'service/b')).toBe('not-in-code');
    expect(await serviceBySlug('b')).not.toBeNull();

    const replace = await run(content([service('a', 'א')]), { mode: 'replace' });
    expect(outcome(replace, 'service/b')).toBe('removed');
    expect(outcome(replace, 'service/owners')).toBe('protected');
    expect(await serviceBySlug('b')).toBeNull();
    expect(await getPublished('service', 'b')).toBeNull();
    expect(await getEntry(post.id)).not.toBeNull();

    const check = await checkContent(content([service('a', 'א')]), { environment: 'production' });
    const forced = await applyContent(content([service('a', 'א')]), {
      environment: 'production', mode: 'replace', force: true, expectPlan: check.plan.id, publish: 'publish',
    });
    expect(outcome(forced, 'service/owners')).toBe('removed');
    expect(forced.items.find((i) => i.key === 'service/owners')?.forced).toBe(true);
    expect(await getEntry(post.id)).not.toBeNull();
  });

  it('applies to the scope asked for only', async () => {
    await run(content([service('a', 'א'), service('b', 'ב')], { entries: { page: [{ slug: 'p', title: 'עמוד', data: { body: 'גוף' } }] } }), { mode: 'add' });
    const result = await run(content([], { entries: { page: [] } }), { mode: 'replace', scope: ['service/a'] });
    expect(outcome(result, 'service/a')).toBe('removed');
    expect(result.items.some((item) => item.key === 'service/b' || item.key === 'page/p')).toBe(false);
    expect(await serviceBySlug('b')).not.toBeNull();
    expect(await getEntryBySlug('page', 'p')).not.toBeNull();
  });

  it('does not remove an entry something staying on the site links to, unless forced', async () => {
    const declared = mergeContent(content([service('a', 'א')]), {
      entries: { post: [{ slug: 'p', title: 'כתבה', data: { excerpt: 'א', body: 'ב', relatedService: ref('service', 'a') } }] },
    });
    await run(declared, { mode: 'add' });
    const owners = (await getEntryBySlug('post', 'p'))!;
    await updateEntry(owners.id, { title: 'כתבה של הבעלים', data: owners.data }, OWNER);

    const result = await run(content([]), { mode: 'replace', scope: ['service'] });
    expect(outcome(result, 'service/a')).toBe('in-use');
    expect(await serviceBySlug('a')).not.toBeNull();
    const forced = await run(content([]), { mode: 'replace', scope: ['service'], force: true });
    expect(outcome(forced, 'service/a')).toBe('removed');
  });

  it('brings back, without force, what an earlier run of the code removed', async () => {
    await run(content([service('a', 'א')]), { mode: 'add' });
    const id = (await serviceBySlug('a'))!.id;
    await run(content([]), { mode: 'replace' });
    const result = await run(content([service('a', 'א')]), { mode: 'add' });
    expect(outcome(result, 'service/a')).toBe('recreated');
    expect((await serviceBySlug('a'))?.id).toBe(id);
  });
});

describe('an edit between the check and the write', () => {
  it('stops an apply whose plan changed since the check', async () => {
    await run(content([service('a', 'א')]), { mode: 'add' });
    const check = await checkContent(content([service('a', 'חדש')]), { environment: 'preview' });
    const entry = (await serviceBySlug('a'))!;
    await updateEntry(entry.id, { title: 'הבעלים', data: entry.data }, OWNER);
    await expect(applyContent(content([service('a', 'חדש')]), { environment: 'preview', mode: 'update', force: true, expectPlan: check.plan.id }))
      .rejects.toThrow(/השתנה מאז הבדיקה/);
    expect((await serviceBySlug('a'))?.title).toBe('הבעלים');
  });

  it('reports a save that lands between the plan and the write as a conflict, and does not overwrite it', async () => {
    await run(content([service('a', 'א'), service('gone', 'ג')]), { mode: 'add' });
    const declared = content([service('a', 'מהקוד')]);
    const plan = await planContent(declared, { environment: 'development' });
    const decisions = decide(plan, { mode: 'replace', force: true, policy: 'publish' });
    const a = (await serviceBySlug('a'))!;
    const gone = (await serviceBySlug('gone'))!;
    await updateEntry(a.id, { title: 'נשמר באמצע', data: a.data }, OWNER);
    await updateEntry(gone.id, { title: 'נשמר באמצע', data: gone.data }, OWNER);
    const result = await executePlan(plan, decisions, {
      runId: 'run_test', mode: 'replace', force: true, policy: 'publish', policyReason: '', environment: 'development', source: null,
    });
    expect(outcome(result, 'service/a')).toBe('conflict');
    expect(outcome(result, 'service/gone')).toBe('conflict');
    expect(result.status).not.toBe('ok');
    expect((await serviceBySlug('a'))?.title).toBe('נשמר באמצע');
    expect((await serviceBySlug('gone'))?.title).toBe('נשמר באמצע');
  });
});

describe('publication', () => {
  it('in draft mode changes nothing visitors see', async () => {
    await run(content([service('a', 'א'), service('b', 'ב')], { settings: { business: { name: 'לפני' } } }), { mode: 'add' });
    const result = await run(content([service('a', 'א', 'חדש'), service('new', 'חדש')], { settings: { business: { name: 'אחרי' } } }), { mode: 'replace', publish: 'draft' });
    expect(outcome(result, 'service/a')).toBe('updated');
    expect((await getPublished('service', 'a'))?.data.summary).toBe('מה השירות נותן ללקוח.');
    expect((await serviceBySlug('a'))?.hasUnpublishedChanges).toBe(true);
    expect(outcome(result, 'service/new')).toBe('created');
    expect(await getPublished('service', 'new')).toBeNull();
    expect(outcome(result, 'service/b')).toBe('deferred');
    expect(await getPublished('service', 'b')).not.toBeNull();
    expect(outcome(result, 'settings.business')).toBe('deferred');
    expect((await getAdminSettings()).business.name).toBe('לפני');
    // Publishing later, from code, needs no change in content.
    const publish = await run(content([service('a', 'א', 'חדש'), service('new', 'חדש')]), { mode: 'update' });
    expect(outcome(publish, 'service/a')).toBe('published');
    expect(outcome(publish, 'service/new')).toBe('published');
  });

  it('by default publishes in production until the launch, and saves drafts after it', async () => {
    const check = await checkContent(content([service('a', 'א')]), { environment: 'production' });
    expect(check.policy.policy).toBe('publish');
    // Launched: the readiness gate is the admin's business, so the row is written directly here.
    await adminDb().insert(admin.settings).values({ key: 'seo', value: JSON.stringify({ noindexSite: false }), updatedBy: OWNER.id, updatedAt: new Date() });
    const launched = await checkContent(content([service('a', 'א')]), { environment: 'production' });
    expect(launched.plan.launched).toBe(true);
    expect(launched.policy.policy).toBe('draft');
    expect((await checkContent(content([]), { environment: 'preview' })).policy.policy).toBe('publish');
  });
});

describe('settings and menus', () => {
  it('manages only the declared fields of a group, follows the code until the owner saves it, then protects it', async () => {
    await saveSettingsGroup('contact', { email: 'owner-set@example.com' }, SYSTEM_ACTOR);
    const first = await run({ settings: { contact: { phone: '025555555' } } }, { mode: 'update' });
    expect(outcome(first, 'settings.contact')).toBe('updated');
    let settings = await getAdminSettings();
    expect(settings.contact.phone).toBe('025555555');
    expect(settings.contact.email).toBe('owner-set@example.com');

    await saveSettingsGroup('contact', { hours: 'א-ה' }, OWNER);
    const protectedRun = await run({ settings: { contact: { phone: '026666666' } } }, { mode: 'update' });
    expect(outcome(protectedRun, 'settings.contact')).toBe('protected');
    expect((await getAdminSettings()).contact.phone).toBe('025555555');

    const forced = await run({ settings: { contact: { phone: '026666666' } } }, { mode: 'update', force: true });
    expect(outcome(forced, 'settings.contact')).toBe('updated');
    settings = await getAdminSettings();
    expect(settings.contact.phone).toBe('026666666');
    expect(settings.contact.hours).toBe('א-ה');
  });

  it('replaces a menu the code owns', async () => {
    await run({ settings: { navigation: { header: [{ label: 'א', href: '/a' }] } } }, { mode: 'add' });
    const result = await run({ settings: { navigation: { header: [{ label: 'ב', href: '/b' }] } } }, { mode: 'update' });
    expect(outcome(result, 'settings.navigation')).toBe('updated');
    expect((await getAdminSettings()).navigation.header).toEqual([{ label: 'ב', href: '/b' }]);
  });
});

describe('links and files', () => {
  it('creates a link\'s target first, whatever the order in the declaration', async () => {
    const result = await run({
      entries: {
        post: [{ slug: 'p', title: 'כתבה', data: { excerpt: 'א', body: 'ב', categories: [ref('category', 'guides')], relatedService: ref('service', 's') } }],
        category: [{ slug: 'guides', title: 'מדריכים' }],
        service: [service('s', 'שירות')],
      },
    }, { mode: 'add' });
    expect(result.status).toBe('ok');
    const category = (await getEntryBySlug('category', 'guides'))!;
    const post = (await getEntryBySlug('post', 'p'))!;
    expect(post.data.categories).toEqual([category.id]);
    expect(post.data.relatedService).toBe((await serviceBySlug('s'))!.id);
  });

  it('reports a link to an entry that exists nowhere, and a link of the wrong type', async () => {
    const check = await checkContent({
      entries: {
        post: [
          { slug: 'p', title: 'כתבה', data: { excerpt: 'א', body: 'ב', categories: [ref('category', 'nope')] } },
          { slug: 'q', title: 'כתבה', data: { excerpt: 'א', body: 'ב', relatedService: ref('category', 'x') } },
        ],
      },
    }, { environment: 'development' });
    expect(check.plan.items.find((i) => i.key === 'post/p')?.problems.join(' ')).toContain('category/nope');
    expect(check.plan.items.find((i) => i.key === 'post/q')?.problems.join(' ')).toContain('service');
  });

  it('drops a link to an entry the owner deleted, and says so', async () => {
    await run(content([service('s', 'שירות')]), { mode: 'add' });
    await deleteEntry((await serviceBySlug('s'))!.id, OWNER);
    const result = await run(mergeContent(content([service('s', 'שירות')]), {
      entries: { post: [{ slug: 'p', title: 'כתבה', data: { excerpt: 'א', body: 'ב', relatedService: ref('service', 's') } }] },
    }), { mode: 'add' });
    expect(outcome(result, 'post/p')).toBe('created');
    expect((await getEntryBySlug('post', 'p'))?.data.relatedService).toBeNull();
    expect(result.items.find((i) => i.key === 'post/p')?.warnings.join(' ')).toContain('service/s');
  });

  it('uploads a file once and reuses it', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'content-media-'));
    mkdirSync(path.join(root, 'photos'));
    writeFileSync(path.join(root, 'photos', 'hero.png'), PNG);
    const declared: SiteContent = {
      entries: { page: [{ slug: 'with-image', title: 'עמוד', data: { body: 'גוף', image: mediaFile('photos/hero.png', { alt: 'הסדנה מבפנים' }) } }] },
      settings: { business: { logoUrl: mediaFile('photos/hero.png', { alt: 'הסדנה מבפנים' }) } },
    };
    const first = await run(declared, { mode: 'add', mediaRoot: root });
    expect(first.media.map((m) => m.outcome)).toEqual(['uploaded']);
    const page = (await getEntryBySlug('page', 'with-image'))!;
    expect(String(page.data.image)).toMatch(/^med_/);
    expect((await getAdminSettings()).business.logoUrl).toBe(page.data.image);
    const again = await planContent(declared, { environment: 'development', mediaRoot: root });
    expect(again.media[0]?.existingId).toBe(page.data.image);
    expect(again.items.every((i) => i.state === 'same')).toBe(true);

    const unsafe = await planContent({ entries: { page: [
      { slug: 'y', title: 'y', data: { body: 'y', image: mediaFile('../outside.png', { alt: 'x' }) } },
      { slug: 'z', title: 'z', data: { body: 'z', image: mediaFile('photos/hero.png') } },
    ] } }, { environment: 'development', mediaRoot: root });
    expect(unsafe.media.find((m) => m.file === '../outside.png')?.problem).toContain('בתוך');
    expect(unsafe.media.find((m) => m.file === 'photos/hero.png')?.problem).toContain('alt');
  });

  it('holds a file where it would not reach the site, writes the rest, and adds it once there is storage', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'content-media-'));
    mkdirSync(path.join(root, 'photos'));
    writeFileSync(path.join(root, 'photos', 'hero.png'), PNG);
    writeFileSync(path.join(root, 'photos', 'other.png'), Buffer.concat([PNG, Buffer.from([0])]));
    // Uploaded earlier, where there was storage: on the site already.
    await run({
      entries: { page: [{ slug: 'with-image', title: 'עמוד', data: { body: 'גוף', image: mediaFile('photos/hero.png', { alt: 'הסדנה' }) } }] },
      settings: { business: { logoUrl: mediaFile('photos/hero.png', { alt: 'הסדנה' }) } },
    }, { mode: 'add', mediaRoot: root });
    const heroId = (await getEntryBySlug('page', 'with-image'))!.data.image;

    const declared: SiteContent = {
      entries: { page: [
        { slug: 'new', title: 'חדש', data: { body: 'גוף', image: mediaFile('photos/other.png', { alt: 'x' }) } },
        { slug: 'with-image', title: 'עמוד מעודכן', data: { body: 'גוף', image: mediaFile('photos/other.png', { alt: 'x' }) } },
      ] },
      settings: { business: { logoUrl: mediaFile('photos/other.png', { alt: 'x' }), tagline: 'שורה' } },
    };
    const item = (plan: { items: PlanItem[] }, key: string): PlanItem => plan.items.find((i) => i.key === key)!;

    // A hosted preview without S3: its databases are not on this machine, so
    // a file kept on this machine's disk would never reach it.
    vi.stubEnv('CONTENT_DB_URL', 'libsql://site-content.example.turso.io');
    vi.stubEnv('ADMIN_DB_URL', 'libsql://site-admin.example.turso.io');
    resetEnvCache();
    try {
      const check = await checkContent(declared, { environment: 'preview', mediaRoot: root });
      expect(check.plan.media[0]?.problem).toBeNull();
      expect(check.plan.media[0]?.waiting).toContain('S3');
      expect(check.plan.items.every((item) => item.state !== 'invalid')).toBe(true);
      // A new entry is written without the file; an existing one keeps its image.
      expect(item(check.plan, 'page/new').state).toBe('missing');
      expect(item(check.plan, 'page/new').warnings.join(' ')).toContain('data.image: נכתב ריק');
      expect(item(check.plan, 'page/with-image').changes).toEqual(['title']);
      expect(item(check.plan, 'page/with-image').warnings.join(' ')).toContain('data.image: לא שונה');
      // A settings field set to the file is left as it is.
      expect(item(check.plan, 'settings.business').values).toEqual({ tagline: 'שורה' });
      const text = toText(checkReport(check));
      expect(text).toContain('ממתינים לאחסון');
      expect(text).toContain('הריצו update');

      const written = await run(declared, { mode: 'update', mediaRoot: root, environment: 'preview' });
      expect(written.status).toBe('ok');
      expect(written.media.map((m) => m.outcome)).toEqual(['waiting']);
      expect(outcome(written, 'page/new')).toBe('created');
      expect(outcome(written, 'page/with-image')).toBe('updated');
      expect((await getEntryBySlug('page', 'new'))!.data.image).toBeNull();
      expect((await getEntryBySlug('page', 'with-image'))!.data.image).toBe(heroId);
      expect((await getAdminSettings()).business.logoUrl).toBe(heroId);
      expect((await getAdminSettings()).business.tagline).toBe('שורה');
      expect(toText(runReport(written))).toContain('ממתין לאחסון קבצים');
      // Again without storage: nothing to do, the file still waits.
      const again = await planContent(declared, { environment: 'preview', mediaRoot: root });
      expect(again.items.map((item) => item.state)).toEqual(['same', 'same', 'same']);
    } finally {
      vi.unstubAllEnvs();
      resetEnvCache();
    }

    // Both databases on this machine, as the browser tests' are in CI: the
    // site is served from here, so local storage reaches it. The next update
    // uploads the file and fills every field that waited for it.
    const local = await planContent(declared, { environment: 'preview', mediaRoot: root });
    expect(local.media[0]?.waiting).toBeNull();
    expect(local.items.map((item) => item.state)).toEqual(['differs', 'differs', 'differs']);
    const completed = await run(declared, { mode: 'update', mediaRoot: root, environment: 'preview' });
    expect(completed.media.map((m) => m.outcome)).toEqual(['uploaded']);
    const otherId = completed.media[0]?.id;
    expect(otherId).toMatch(/^med_/);
    expect((await getEntryBySlug('page', 'new'))!.data.image).toBe(otherId);
    expect((await getEntryBySlug('page', 'with-image'))!.data.image).toBe(otherId);
    expect((await getAdminSettings()).business.logoUrl).toBe(otherId);
  });

  it('counts local file storage as reaching the site only where the site runs on this machine', () => {
    const local = { content: 'file:./.data/public.db', admin: 'file:./.data/admin.db' };
    const hosted = { content: 'libsql://a.example.turso.io', admin: 'libsql://b.example.turso.io' };
    expect(localFilesReachSite('development', hosted)).toBe(true);
    expect(localFilesReachSite('preview', local)).toBe(true);
    expect(localFilesReachSite('preview', hosted)).toBe(false);
    expect(localFilesReachSite('preview', { content: local.content, admin: hosted.admin })).toBe(false);
    expect(localFilesReachSite('production', hosted)).toBe(false);
  });
});

describe('renames from code', () => {
  it('renames an entry the code owns and keeps its old address working', async () => {
    await run(content([service('old-name', 'שירות')]), { mode: 'add' });
    const id = (await serviceBySlug('old-name'))!.id;
    const result = await run(content([{ ...service('new-name', 'שירות'), renamedFrom: 'old-name' } as ReturnType<typeof service>]), { mode: 'replace' });
    expect(outcome(result, 'service/new-name')).toBe('updated');
    expect((await serviceBySlug('new-name'))?.id).toBe(id);
    expect((await listRedirects()).some((r) => r.fromPath === '/services/old-name' && r.toPath === '/services/new-name')).toBe(true);
  });
});

describe('undo', () => {
  it('puts back entries, removed entries, settings and what was on the site', async () => {
    await run(content([service('a', 'א'), service('b', 'ב')], { settings: { business: { name: 'לפני' } } }), { mode: 'add' });
    const a = (await serviceBySlug('a'))!;
    await updateEntry(a.id, { title: 'של הבעלים', data: a.data }, OWNER);
    await publishEntry(a.id, OWNER);

    const declared = content([service('a', 'מהקוד'), service('c', 'חדש')], { settings: { business: { name: 'אחרי' } } });
    const forced = await run(declared, { mode: 'replace', force: true });
    expect(forced.runId).toBeTruthy();
    expect((await getAdminSettings()).business.name).toBe('אחרי');
    expect(await serviceBySlug('b')).toBeNull();

    const undone = await undoRun(forced.runId!, { environment: 'development' });
    expect(undone.status).toBe('ok');
    expect((await serviceBySlug('a'))?.title).toBe('של הבעלים');
    expect((await getPublished('service', 'a'))?.title).toBe('של הבעלים');
    expect(await serviceBySlug('b')).not.toBeNull();
    expect(await getPublished('service', 'b')).not.toBeNull();
    expect(await serviceBySlug('c')).toBeNull();
    expect((await getAdminSettings()).business.name).toBe('לפני');

    await expect(undoRun(forced.runId!, { environment: 'development' })).rejects.toThrow(/כבר בוטלה/);
    const runs = await readRuns();
    expect(runs[0]?.mode).toBe('undo');
    expect(runs.find((r) => r.id === forced.runId)?.undoneBy).toBe(runs[0]?.id);
  });

  it('leaves alone what was changed since the run, unless forced', async () => {
    await run(content([service('a', 'א')]), { mode: 'add' });
    const updated = await run(content([service('a', 'מהקוד')]), { mode: 'update' });
    const a = (await serviceBySlug('a'))!;
    await updateEntry(a.id, { title: 'של הבעלים אחרי הריצה', data: a.data }, OWNER);
    const result = await undoRun('last', { environment: 'development' });
    expect(outcome(result, 'service/a')).toBe('conflict');
    expect((await serviceBySlug('a'))?.title).toBe('של הבעלים אחרי הריצה');
    await expect(undoRun(updated.runId!, { environment: 'preview' })).rejects.toThrow(/סביבת/);
  });
});

describe('one run at a time', () => {
  it('refuses to write while another run holds the lock, and takes over a lock that expired', async () => {
    expect((await acquireLock('run_other')).ok).toBe(true);
    await expect(run(content([service('a', 'א')]), { mode: 'add' })).rejects.toThrow(/פעילה/);
    expect(await serviceBySlug('a')).toBeNull();
    await releaseLock('run_other');

    const longAgo = new Date(Date.now() - LOCK_LEASE_MS - 60_000);
    expect((await acquireLock('run_dead', longAgo)).ok).toBe(true);
    const result = await run(content([service('a', 'א')]), { mode: 'add' });
    expect(outcome(result, 'service/a')).toBe('created');
    expect(await adminDb().select().from(admin.settings).where(eq(admin.settings.key, LOCK_KEY))).toEqual([]);
  });
});

describe('the declaration', () => {
  it('reports unknown types, groups and fields, duplicates and shapes, and writes nothing while it does', async () => {
    const declared = {
      entries: {
        nope: [],
        home: [{ slug: 'home', title: 'x' }],
        service: [service('a', 'א'), service('a', 'א'), { slug: 'b', title: 'ב', data: { summary: 'א', body: 'ב', sumary: 'טעות' } }],
      },
      settings: { nosuch: { a: 1 } },
    } as unknown as SiteContent;
    const plan = await planContent(declared, { environment: 'development' });
    expect(plan.problems.join(' ')).toContain('nope');
    expect(plan.problems.join(' ')).toContain('home');
    expect(plan.problems.join(' ')).toContain('פעמיים');
    expect(plan.problems.join(' ')).toContain('nosuch');
    expect(plan.items.find((i) => i.key === 'service/b')?.problems.join(' ')).toContain('sumary');
    await expect(run(declared, { mode: 'add' })).rejects.toThrow(/אינם תקינים/);
    expect(await serviceBySlug('a')).toBeNull();
  });

  it('refuses a scope that names nothing', async () => {
    const plan = await planContent(content([]), { environment: 'development', scope: ['service/missing', 'settings.nope'] });
    expect(plan.problems.length).toBe(2);
  });

  it('layers the example site over the site\'s own content', () => {
    const merged = mergeContent(
      defineContent({ settings: { navigation: { footer: [], ctaLabel: 'א' } }, entries: { page: [{ slug: 'a', title: 'א' }], home: { title: 'א' } } }),
      defineContent({ settings: { navigation: { ctaLabel: 'ב' } }, entries: { page: [{ slug: 'b', title: 'ב' }, { slug: 'a', title: 'א2' }], home: { title: 'ב' } } }),
    );
    expect(merged.settings?.navigation).toEqual({ footer: [], ctaLabel: 'ב' });
    expect((merged.entries?.page as Array<{ slug: string; title: string }>).map((p) => `${p.slug}:${p.title}`)).toEqual(['a:א2', 'b:ב']);
    expect((merged.entries?.home as { title: string }).title).toBe('ב');
  });
});

describe('the engine pieces it adds', () => {
  it('refuses to delete an entry saved since the caller looked, and restores a deleted one under its id and address', async () => {
    const entry = await createEntry('service', { slug: 'x', title: 'x', data: { summary: 'א', body: 'ב' } }, OWNER);
    await publishEntry(entry.id, OWNER);
    await updateEntry(entry.id, { title: 'y', data: entry.data }, OWNER);
    await expect(deleteEntry(entry.id, OWNER, { expectedVersion: 1 })).rejects.toThrow(/עודכן/);
    expect(await getEntry(entry.id)).not.toBeNull();
    await deleteEntry(entry.id, OWNER, { expectedVersion: 2 });
    expect(await getEntry(entry.id)).toBeNull();
    const restored = await restoreDeletedEntry(entry.id, OWNER);
    expect(restored.slug).toBe('x');
    expect(restored.status).toBe('draft');
    expect(await getPublished('service', 'x')).toBeNull();
    await createEntry('service', { slug: 'taken', title: 't', data: { summary: 'א', body: 'ב' } }, OWNER);
    const other = await createEntry('service', { slug: 'other', title: 'o', data: { summary: 'א', body: 'ב' } }, OWNER);
    await updateEntry(other.id, { slug: 'taken-later', title: 'o', data: other.data }, OWNER);
    await deleteEntry(other.id, OWNER);
    await createEntry('service', { slug: 'taken-later', title: 'n', data: { summary: 'א', body: 'ב' } }, OWNER);
    await expect(restoreDeletedEntry(other.id, OWNER)).rejects.toThrow(/תפוסה/);
  });
});

describe('the command', () => {
  it('reads its arguments', () => {
    expect(parseContentArgs([])).toMatchObject({ action: 'check', force: false, publish: 'auto' });
    expect(parseContentArgs(['replace', '--force', '--plan', 'abc123', '--only', 'service,settings.navigation', '--publish', 'draft']))
      .toMatchObject({ action: 'replace', force: true, plan: 'abc123', only: ['service', 'settings.navigation'], publish: 'draft' });
    expect(parseContentArgs(['undo', 'run_1'])).toMatchObject({ action: 'undo', run: 'run_1' });
    expect(parseContentArgs(['update'], { CONTENT_CONFIRM: 'production' }).confirm).toBe('production');
    expect(() => parseContentArgs(['undo'])).toThrow();
    expect(() => parseContentArgs(['--publish', 'sometimes'])).toThrow();
    expect(() => parseContentArgs(['remove'])).toThrow();
  });

  it('refuses a production write nobody confirmed, and force without a plan outside development', () => {
    expect(() => guardContentArgs(parseContentArgs(['update']), 'production')).toThrow(/Production/);
    expect(() => guardContentArgs(parseContentArgs(['check']), 'production')).not.toThrow();
    expect(() => guardContentArgs(parseContentArgs(['update', '--confirm', 'production']), 'production')).not.toThrow();
    expect(() => guardContentArgs(parseContentArgs(['update', '--force']), 'preview')).toThrow(/plan/);
    expect(() => guardContentArgs(parseContentArgs(['update', '--force']), 'development')).not.toThrow();
    expect(() => guardContentArgs(parseContentArgs(['undo', 'last']), 'production')).toThrow(/Production/);
  });
});

describe('after an undo, protection is where it was', () => {
  it('gives the owner\'s restored text back its protection', async () => {
    await run(content([service('a', 'א')]), { mode: 'add' });
    const a = (await serviceBySlug('a'))!;
    await updateEntry(a.id, { title: 'של הבעלים', data: a.data }, OWNER);
    const forced = await run(content([service('a', 'מהקוד')]), { mode: 'update', force: true });
    await undoRun(forced.runId!, { environment: 'development' });
    expect((await serviceBySlug('a'))?.title).toBe('של הבעלים');
    const next = await run(content([service('a', 'מהקוד')]), { mode: 'update' });
    expect(outcome(next, 'service/a')).toBe('protected');
  });

  it('keeps a settings group the owner saved protected once a forced overwrite is undone', async () => {
    await saveSettingsGroup('contact', { phone: '021111111' }, OWNER);
    const forced = await run({ settings: { contact: { phone: '022222222' } } }, { mode: 'update', force: true });
    await undoRun(forced.runId!, { environment: 'development' });
    expect((await getAdminSettings()).contact.phone).toBe('021111111');
    const next = await run({ settings: { contact: { phone: '022222222' } } }, { mode: 'update' });
    expect(outcome(next, 'settings.contact')).toBe('protected');
  });

  it('keeps an entry deleted in the admin deleted once its forced recreation is undone', async () => {
    await run(content([service('a', 'א')]), { mode: 'add' });
    await deleteEntry((await serviceBySlug('a'))!.id, OWNER);
    const forced = await run(content([service('a', 'א')]), { mode: 'add', force: true });
    expect(outcome(forced, 'service/a')).toBe('recreated');
    await undoRun(forced.runId!, { environment: 'development' });
    expect(await serviceBySlug('a')).toBeNull();
    const next = await run(content([service('a', 'א')]), { mode: 'add' });
    expect(outcome(next, 'service/a')).toBe('deleted-in-admin');
  });

  it('treats a version the owner restores in the admin as whoever wrote it', async () => {
    const { restoreVersion } = await import('@core/content/entries');
    await run(content([service('a', 'א')]), { mode: 'add' });
    const a = (await serviceBySlug('a'))!;
    await updateEntry(a.id, { title: 'של הבעלים', data: a.data }, OWNER);
    expect(outcome(await run(content([service('a', 'א', 'חדש')]), { mode: 'update' }), 'service/a')).toBe('protected');
    // The owner goes back to the code's version: the entry follows the code again.
    await restoreVersion(a.id, 1, OWNER);
    expect(outcome(await run(content([service('a', 'א', 'חדש')]), { mode: 'update' }), 'service/a')).toBe('updated');
  });
});
