import 'server-only';
import { cache } from 'react';
import { adminDb, ensureAdminSchema, ensurePublicReadable, ensurePublicSchema, publicRead, publicWrite } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import * as pub from '@core/db/schema/public';
import { objectSchema, fieldErrors } from './schema';
import { writeAudit } from '@core/util/audit';
import { ContentError, type Actor } from './entries';
import { settingsGroups, siteSettingsDefaults, type SiteSettings } from '@site/settings';
import { evaluateSetup } from './setup';
import { eq } from 'drizzle-orm';

/**
 * SITE SETTINGS — business identity, branding, contact details, SEO defaults,
 * social profiles, accessibility and retention.
 *
 * Settings use the same field system as content, so the admin form, the help
 * text and the validation all come from one declaration in
 * `src/site/settings.ts`. Defaults live in code; the database holds only what
 * the owner actually changed, which makes a fresh clone work immediately and
 * makes an upgrade of the defaults visible without a migration.
 *
 * Unlike content, settings are saved **and applied at once** — there is no
 * draft state for a phone number. The write goes to both databases in one
 * action and the site is revalidated.
 */

type SettingsRecord = Record<string, Record<string, unknown>>;

function mergeGroup(groupKey: string, stored: Record<string, unknown> | undefined): Record<string, unknown> {
  const defaults = (siteSettingsDefaults as unknown as SettingsRecord)[groupKey] ?? {};
  return { ...defaults, ...(stored ?? {}) };
}

function parse(raw: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

async function readUncached(source: 'public' | 'admin', strict = false): Promise<SettingsRecord> {
  const out: SettingsRecord = {};
  try {
    if (source === 'public') {
      await ensurePublicReadable();
      const rows = await publicRead().select().from(pub.settings);
      for (const row of rows) out[row.key] = parse(row.value) ?? {};
    } else {
      await ensureAdminSchema();
      const rows = await adminDb().select().from(admin.settings);
      for (const row of rows) out[row.key] = parse(row.value) ?? {};
    }
  } catch (error) {
    if (strict) throw error;
    // No database yet (first boot, or a build with no credentials): the pure
    // defaults still produce a complete, renderable site.
  }
  const merged: SettingsRecord = {};
  for (const group of settingsGroups) merged[group.key] = mergeGroup(group.key, out[group.key]);
  return merged;
}

/**
 * Memoised for the duration of one request.
 *
 * Settings are read by the root layout, the site layout, the metadata builder,
 * the JSON-LD builders, the header, the footer and any section that needs a
 * phone number — eight or more times to render one page. Without this, that is
 * eight round trips to the database for a table that cannot change mid-request.
 *
 * `cache` falls through to a plain call outside a React render (a script, a
 * test, a cron job), so nothing depends on being inside a request.
 */
const readAll = cache(readUncached);

/** Live settings as the website sees them. */
export async function getSiteSettings(): Promise<SiteSettings> {
  return (await readAll('public')) as unknown as SiteSettings;
}

/**
 * Live settings, or the database's error — never the defaults in its place.
 * For a caller that acts on what the owner chose and must not act on a
 * default by mistake: deleting by the retention windows the owner set.
 */
export async function getSiteSettingsStrict(): Promise<SiteSettings> {
  return (await readUncached('public', true)) as unknown as SiteSettings;
}

/** Working copy as the admin sees it. Identical in practice — see the note above. */
export async function getAdminSettings(): Promise<SiteSettings> {
  return (await readAll('admin')) as unknown as SiteSettings;
}

export async function saveSettingsGroup(
  groupKey: string,
  values: Record<string, unknown>,
  actor: Actor,
): Promise<Record<string, unknown>> {
  const group = settingsGroups.find((g) => g.key === groupKey);
  if (!group) throw new ContentError('קבוצת הגדרות לא מוכרת.', 404, 'not_found');

  const current = mergeGroup(groupKey, (await readUncached('admin'))[groupKey]);
  const parsed = objectSchema(group.fields).safeParse({ ...current, ...values });
  if (!parsed.success) {
    throw new ContentError('חלק מהשדות אינם תקינים.', 422, 'validation_failed', fieldErrors(parsed.error));
  }

  // Launch: showing the site to search engines waits for the readiness list
  // (`./readiness`). Hiding it again never does.
  if (groupKey === 'seo' && current.noindexSite === true && parsed.data.noindexSite === false) {
    const { launchReadiness } = await import('./readiness');
    const readiness = await launchReadiness();
    if (!readiness.ready) {
      const open = readiness.checks.filter((check) => check.blocking && !check.ok);
      throw new ContentError(
        'האתר עדיין לא מוכן להופיע בגוגל. כדאי להשלים קודם את הפריטים שבלוח הבקרה, תחת "מוכנות להשקה".',
        422, 'not_ready', Object.fromEntries(open.map((check) => [check.key, `${check.label}: ${check.detail}`])),
      );
    }
  }

  const now = new Date();
  const payload = JSON.stringify(parsed.data);

  await ensureAdminSchema();
  await adminDb()
    .insert(admin.settings)
    .values({ key: groupKey, value: payload, updatedBy: actor.id, updatedAt: now })
    .onConflictDoUpdate({ target: admin.settings.key, set: { value: payload, updatedBy: actor.id, updatedAt: now } });

  await ensurePublicSchema();
  await publicWrite()
    .insert(pub.settings)
    .values({ key: groupKey, value: payload, updatedAt: now })
    .onConflictDoUpdate({ target: pub.settings.key, set: { value: payload, updatedAt: now } });

  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'settings.save',
    entityType: 'settings', entityId: groupKey, changes: values, ipHash: actor.ipHash,
  });

  try {
    const { revalidatePath } = await import('next/cache');
    revalidatePath('/', 'layout');
  } catch {
    /* outside a request context */
  }
  return parsed.data;
}

/** Which settings groups are still missing something important. */
export interface SettingsGap {
  group: string;
  groupLabel: string;
  field: string;
  label: string;
  /** Hebrew explanation of why it matters. */
  why: string;
  href: string;
}

export async function findSettingsGaps(): Promise<SettingsGap[]> {
  const settings = (await readAll('admin')) as unknown as SettingsRecord;
  return evaluateSetup(settings, settingsGroups, siteSettingsDefaults).gaps;
}

const SETUP_KEY = '__initial_setup';

export async function isInitialSetupComplete(): Promise<boolean> {
  try {
    await ensureAdminSchema();
    const [row] = await adminDb().select({ value: admin.settings.value })
      .from(admin.settings).where(eq(admin.settings.key, SETUP_KEY)).limit(1);
    return Boolean(row && parse(row.value)?.completedAt);
  } catch {
    return false;
  }
}

/** Mark completion only after checking current persisted values on the server. */
export async function completeInitialSetup(actor: Actor): Promise<void> {
  const values = await readUncached('admin');
  if (!evaluateSetup(values, settingsGroups, siteSettingsDefaults).complete) {
    throw new ContentError('יש להשלים את פרטי החובה לפני סיום ההגדרה.', 422, 'validation_failed');
  }
  await ensureAdminSchema();
  await adminDb().insert(admin.settings)
    .values({ key: SETUP_KEY, value: JSON.stringify({ completedAt: new Date().toISOString() }), updatedBy: actor.id, updatedAt: new Date() })
    .onConflictDoNothing();
  await writeAudit({ actorType: actor.type, actorId: actor.id, action: 'setup.complete', entityType: 'settings', entityId: SETUP_KEY, ipHash: actor.ipHash });
}

export { settingsGroups };
export type { SiteSettings };
