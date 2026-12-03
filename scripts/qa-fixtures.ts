/**
 * `npm run qa:fixtures` — edge-case test content for the accessibility checks.
 *
 * For every collection type with pages of its own, publishes two entries
 * generated from the type's fields (`scripts/qa/content-fixtures.ts`): one
 * with everything filled in, one with only what is required. The browser
 * suite then finds them like any other page and checks each template with its
 * richest and its sparsest content. `-- --remove` deletes them again.
 *
 * Test databases only: refuses to run unless QA_FIXTURES=on, which the engine
 * ignores in production. The entries are marked noindex and say on their face
 * that they are test content.
 */
import './lib/load-env';
import { and, eq, isNull } from 'drizzle-orm';
import { env } from '../src/core/env';
import { adminDb, ensureSchemas, resetDbClients } from '../src/core/db/client';
import { entries as adminEntries, settings as adminSettings } from '../src/core/db/schema/admin';
import { createEntry, deleteEntry, publishEntry, SYSTEM_ACTOR, updateEntry } from '../src/core/content/entries';
import { allContentTypes } from '../src/core/content/registry';
import { entrySchema } from '../src/core/content/schema';
import type { ContentTypeDefinition } from '../src/core/content/types';
import { deleteMedia, getMedia, uploadMedia } from '../src/core/media/service';
import { FIXTURE_SLUGS, fixtureEntry, fixtureTypes, placeholderPng, type FixtureContext, type Variant } from './qa/content-fixtures';

const MARKER_KEY = '__qa_fixtures';
const VARIANTS: Variant[] = ['rich', 'minimal'];

async function readMarker(): Promise<{ mediaId?: string }> {
  const [row] = await adminDb().select({ value: adminSettings.value }).from(adminSettings).where(eq(adminSettings.key, MARKER_KEY)).limit(1);
  try { return row ? (JSON.parse(row.value) as { mediaId?: string }) : {}; } catch { return {}; }
}

async function writeMarker(value: { mediaId?: string } | null): Promise<void> {
  if (!value) {
    await adminDb().delete(adminSettings).where(eq(adminSettings.key, MARKER_KEY));
    return;
  }
  const json = JSON.stringify(value);
  await adminDb().insert(adminSettings)
    .values({ key: MARKER_KEY, value: json, updatedBy: 'system', updatedAt: new Date() })
    .onConflictDoUpdate({ target: adminSettings.key, set: { value: json, updatedAt: new Date() } });
}

async function findEntry(type: string, slug: string): Promise<string | null> {
  const [row] = await adminDb().select({ id: adminEntries.id }).from(adminEntries)
    .where(and(eq(adminEntries.type, type), eq(adminEntries.slug, slug), isNull(adminEntries.deletedAt))).limit(1);
  return row?.id ?? null;
}

async function publishedIds(type: string): Promise<string[]> {
  const rows = await adminDb().select({ id: adminEntries.id }).from(adminEntries)
    .where(and(eq(adminEntries.type, type), eq(adminEntries.status, 'published'), isNull(adminEntries.deletedAt)));
  return rows.map((row) => row.id);
}

async function context(mediaId: string | null): Promise<FixtureContext> {
  const targets = new Map<string, string[]>();
  for (const definition of allContentTypes()) targets.set(definition.name, await publishedIds(definition.name));
  return { mediaId, targets: (type) => targets.get(type) ?? [] };
}

/**
 * The entry as generated, minus any optional field the type's own schema
 * refuses (a pattern the generator cannot guess, say). A required field it
 * cannot fill is an error that names the field.
 */
function valid(definition: ContentTypeDefinition, variant: Variant, ctx: FixtureContext) {
  const entry = fixtureEntry(definition, variant, ctx);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const parsed = entrySchema(definition).safeParse(entry);
    if (parsed.success) return entry;
    const fields = new Set(parsed.error.issues.filter((issue) => issue.path[0] === 'data').map((issue) => String(issue.path[1])));
    const required = definition.fields.filter((field) => fields.has(field.name) && field.required);
    if (required.length || fields.size === 0) {
      throw new Error(`[${definition.name}/${variant}] אי אפשר לייצר ערך תקין לשדות: ${[...fields].join(', ') || parsed.error.issues.map((issue) => issue.message).join('; ')}`);
    }
    for (const name of fields) delete entry.data[name];
  }
  throw new Error(`[${definition.name}/${variant}] לא נוצר פריט תקין.`);
}

async function create(): Promise<void> {
  const marker = await readMarker();
  let mediaId = marker.mediaId && (await getMedia(marker.mediaId)) ? marker.mediaId : null;
  if (!mediaId) {
    const upload = await uploadMedia({
      buffer: placeholderPng(),
      originalName: 'qa-a11y-fixture.png',
      declaredMime: 'image/png',
      alt: 'תמונת בדיקה: מלבן אפור בלי תוכן',
      folder: 'qa',
    }, SYSTEM_ACTOR);
    if (!upload.ok) console.warn(`  ! לא הועלתה תמונת בדיקה (${upload.error}); שדות תמונה יישארו ריקים.`);
    mediaId = upload.ok ? upload.item.id : null;
    await writeMarker({ mediaId: mediaId ?? undefined });
  }

  const types = fixtureTypes(allContentTypes());
  const created: Array<{ definition: ContentTypeDefinition; variant: Variant; id: string }> = [];
  for (const definition of types) {
    for (const variant of VARIANTS) {
      const slug = FIXTURE_SLUGS[variant];
      const existing = await findEntry(definition.name, slug);
      if (existing) {
        console.info(`  · ${definition.name}/${slug} כבר קיים`);
        continue;
      }
      const entry = await createEntry(definition.name, valid(definition, variant, await context(mediaId)), SYSTEM_ACTOR);
      await publishEntry(entry.id, SYSTEM_ACTOR);
      created.push({ definition, variant, id: entry.id });
      console.info(`  ✓ ${definition.name}/${slug}`);
    }
  }

  // Relations to types created later in the loop: filled in now that every fixture exists.
  const ctx = await context(mediaId);
  for (const { definition, variant, id } of created) {
    if (variant !== 'rich' || !definition.fields.some((field) => field.kind === 'relation')) continue;
    const entry = valid(definition, variant, ctx);
    await updateEntry(id, { title: entry.title, data: entry.data }, SYSTEM_ACTOR);
    await publishEntry(id, SYSTEM_ACTOR);
  }
  console.info(`\nתוכן הבדיקה פורסם: ${types.map((definition) => definition.route!.pattern).join(', ')} (${VARIANTS.join(' + ')}).`);
}

async function remove(): Promise<void> {
  for (const definition of fixtureTypes(allContentTypes())) {
    for (const variant of VARIANTS) {
      const id = await findEntry(definition.name, FIXTURE_SLUGS[variant]);
      if (!id) continue;
      await deleteEntry(id, SYSTEM_ACTOR);
      console.info(`  ✗ ${definition.name}/${FIXTURE_SLUGS[variant]}`);
    }
  }
  const marker = await readMarker();
  if (marker.mediaId) await deleteMedia(marker.mediaId, SYSTEM_ACTOR);
  await writeMarker(null);
  console.info('\nתוכן הבדיקה נמחק.');
}

async function main(): Promise<void> {
  if (!env.qaFixtures) {
    console.error('תוכן בדיקה נכתב רק למסד בדיקות: הגדירו QA_FIXTURES=on (המשתנה מתעלם בפרודקשן) והריצו שוב.');
    process.exit(1);
  }
  await ensureSchemas();
  try {
    if (process.argv.includes('--remove')) await remove();
    else await create();
  } finally {
    resetDbClients();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
