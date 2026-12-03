import 'server-only';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import { adminDb, ensureAdminSchema, ensurePublicReadable, ensurePublicSchema, publicRead, publicWrite } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import * as pub from '@core/db/schema/public';
import { newId } from '@core/security/crypto';
import { safeRedirectPath } from '@core/security/urls';
import { settingsGroups } from '@site/settings';
import { writeAudit } from '@core/util/audit';
import { entrySchema, fieldErrors, sanitizeData } from './schema';
import { defaultDataFor } from './fields';
import { entryPath, getContentType, isReservedPath, requireContentType } from './registry';
import type { ContentTypeDefinition, Entry, EntrySeo, EntryStatus, PublishedEntry } from './types';

/**
 * THE ENTRY REPOSITORY — every read and write of content goes through here.
 *
 * Two copies of every entry exist:
 *   • the **working copy** in the admin database, in any state;
 *   • the **published copy** in the content database, which is what the website
 *     reads. A draft therefore cannot leak: it is not merely hidden by a query
 *     filter, it is not in that database at all.
 *
 * Publishing copies working → public and revalidates the affected routes, so an
 * edit is live in seconds with no rebuild and no redeploy.
 */

export class ContentError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = 'invalid',
    readonly details?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ContentError';
  }
}

export interface Actor {
  id: string;
  /** `system`: a script (setup, seed) or the scheduled job. */
  type: 'admin' | 'system';
  ipHash?: string | null;
}

export const SYSTEM_ACTOR: Actor = { id: 'system', type: 'system' };

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toEntry(row: admin.AdminEntryRow): Entry {
  return {
    id: row.id,
    type: row.type,
    slug: row.slug,
    title: row.title,
    data: parseJson<Record<string, unknown>>(row.data, {}),
    seo: parseJson<EntrySeo>(row.seo, {}),
    status: row.status,
    sortOrder: row.sortOrder,
    featured: row.featured,
    version: row.version,
    hasUnpublishedChanges: row.hasUnpublishedChanges,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
  };
}

function toPublished(row: pub.PublicEntryRow): PublishedEntry {
  return {
    id: row.id,
    type: row.type,
    slug: row.slug,
    title: row.title,
    data: parseJson<Record<string, unknown>>(row.data, {}),
    seo: parseJson<EntrySeo>(row.seo, {}),
    sortOrder: row.sortOrder,
    featured: row.featured,
    publishedAt: row.publishedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ── Working copy: reads ─────────────────────────────────────────────────────

export interface ListParams {
  status?: EntryStatus | 'all';
  search?: string;
  limit?: number;
  offset?: number;
  sort?: 'sortOrder' | 'updatedAt' | 'publishedAt' | 'title';
  dir?: 'asc' | 'desc';
  featured?: boolean;
  /** Only entries changed at or after this moment. */
  updatedSince?: Date;
}

function listConditions(params: ListParams): SQL[] {
  const conditions: SQL[] = [isNull(admin.entries.deletedAt)];
  if (params.status && params.status !== 'all') conditions.push(eq(admin.entries.status, params.status));
  if (params.featured !== undefined) conditions.push(eq(admin.entries.featured, params.featured));
  if (params.updatedSince) conditions.push(gte(admin.entries.updatedAt, params.updatedSince));
  if (params.search?.trim()) {
    const term = `%${params.search.trim().replace(/[%_]/g, '')}%`;
    const clause = or(like(admin.entries.title, term), like(admin.entries.slug, term), like(admin.entries.data, term));
    if (clause) conditions.push(clause);
  }
  return conditions;
}

const SORT_COLUMNS = {
  sortOrder: admin.entries.sortOrder,
  updatedAt: admin.entries.updatedAt,
  publishedAt: admin.entries.publishedAt,
  title: admin.entries.title,
} as const;

export async function listEntries(
  type: string,
  params: ListParams = {},
): Promise<{ entries: Entry[]; total: number }> {
  const definition = requireContentType(type);
  await ensureAdminSchema();
  const db = adminDb();

  const where = and(eq(admin.entries.type, type), ...listConditions(params));

  const sortKey = params.sort ?? definition.admin?.defaultSort?.field ?? (definition.admin?.sortable ? 'sortOrder' : 'updatedAt');
  const dir = params.dir ?? definition.admin?.defaultSort?.dir ?? (sortKey === 'sortOrder' || sortKey === 'title' ? 'asc' : 'desc');
  const column = SORT_COLUMNS[sortKey];

  const rows = await db
    .select()
    .from(admin.entries)
    .where(where)
    .orderBy(dir === 'asc' ? asc(column) : desc(column))
    .limit(Math.min(params.limit ?? 50, 200))
    .offset(params.offset ?? 0);

  const [countRow] = await db.select({ c: sql<number>`count(*)` }).from(admin.entries).where(where);
  return { entries: rows.map(toEntry), total: Number(countRow?.c ?? 0) };
}

/**
 * The same query across several types at once — "everything changed this
 * week", "anything mentioning a word" — for callers that do not start from one
 * type. Only registered types are ever read.
 */
export async function findEntries(
  types: string[],
  params: ListParams = {},
): Promise<{ entries: Entry[]; total: number }> {
  const known = types.filter((type) => Boolean(getContentType(type)));
  if (known.length === 0) return { entries: [], total: 0 };
  await ensureAdminSchema();
  const db = adminDb();
  const where = and(inArray(admin.entries.type, known), ...listConditions(params));
  const sortKey = params.sort ?? 'updatedAt';
  const dir = params.dir ?? (sortKey === 'title' || sortKey === 'sortOrder' ? 'asc' : 'desc');
  const column = SORT_COLUMNS[sortKey];
  const rows = await db
    .select()
    .from(admin.entries)
    .where(where)
    .orderBy(dir === 'asc' ? asc(column) : desc(column), asc(admin.entries.id))
    .limit(Math.min(params.limit ?? 50, 200))
    .offset(params.offset ?? 0);
  const [countRow] = await db.select({ c: sql<number>`count(*)` }).from(admin.entries).where(where);
  return { entries: rows.map(toEntry), total: Number(countRow?.c ?? 0) };
}

/** Counts per status for one type — the inventory without the rows. */
export async function countEntries(type: string): Promise<{ total: number; draft: number; published: number; unpublishedChanges: number }> {
  requireContentType(type);
  await ensureAdminSchema();
  const [row] = await adminDb()
    .select({
      total: sql<number>`count(*)`,
      draft: sql<number>`sum(case when ${admin.entries.status} = 'draft' then 1 else 0 end)`,
      published: sql<number>`sum(case when ${admin.entries.status} = 'published' then 1 else 0 end)`,
      unpublishedChanges: sql<number>`sum(case when ${admin.entries.status} = 'published' and ${admin.entries.hasUnpublishedChanges} = 1 then 1 else 0 end)`,
    })
    .from(admin.entries)
    .where(and(eq(admin.entries.type, type), isNull(admin.entries.deletedAt)));
  return {
    total: Number(row?.total ?? 0),
    draft: Number(row?.draft ?? 0),
    published: Number(row?.published ?? 0),
    unpublishedChanges: Number(row?.unpublishedChanges ?? 0),
  };
}

export async function getEntry(id: string): Promise<Entry | null> {
  await ensureAdminSchema();
  const rows = await adminDb()
    .select()
    .from(admin.entries)
    .where(and(eq(admin.entries.id, id), isNull(admin.entries.deletedAt)))
    .limit(1);
  return rows[0] ? toEntry(rows[0]) : null;
}

export async function getEntryBySlug(type: string, slug: string): Promise<Entry | null> {
  await ensureAdminSchema();
  const rows = await adminDb()
    .select()
    .from(admin.entries)
    .where(and(eq(admin.entries.type, type), eq(admin.entries.slug, slug), isNull(admin.entries.deletedAt)))
    .limit(1);
  return rows[0] ? toEntry(rows[0]) : null;
}

/** Singletons always exist: the first read creates the entry from defaults. */
export async function getSingleton(type: string): Promise<Entry> {
  const definition = requireContentType(type);
  if (definition.kind !== 'singleton') throw new ContentError(`"${type}" אינו סוג יחידני`, 400, 'not_singleton');
  const existing = await getEntryBySlug(type, type);
  if (existing) return existing;
  // The scaffold is created without validation: a brand-new singleton has no
  // content yet, and required fields are enforced the first time it is saved
  // and again before it can be published.
  return createEntry(
    type,
    { slug: type, title: definition.label.singular, data: defaultDataFor(definition.fields) },
    SYSTEM_ACTOR,
    { skipValidation: true },
  );
}

// ── Working copy: writes ────────────────────────────────────────────────────

/**
 * What a save may set. `status` is not here on purpose: an entry becomes
 * published only through `publishEntry`, which copies it to the content
 * database, and leaves that state only through `unpublishEntry` or
 * `deleteEntry`, which remove it. A status column that could be written on its
 * own would describe a copy that does not exist — "published" with nothing on
 * the site, or "draft" with a page still live.
 */
export interface EntryWriteInput {
  slug?: string;
  title: string;
  data: Record<string, unknown>;
  seo?: EntrySeo;
  sortOrder?: number;
  featured?: boolean;
}

function validate(definition: ContentTypeDefinition, input: unknown) {
  const parsed = entrySchema(definition).safeParse(input);
  if (!parsed.success) {
    throw new ContentError('חלק מהשדות אינם תקינים.', 422, 'validation_failed', fieldErrors(parsed.error));
  }
  return parsed.data;
}

/**
 * A deleted entry must not hold its address hostage.
 *
 * The working copy is soft-deleted so it can be recovered and so the audit
 * trail still points at something, but `(type, slug)` is unique, so a deleted
 * row would keep its slug forever: the owner deletes /about, writes it again,
 * and is told the address is taken by something they cannot see. Deleting
 * therefore parks the slug under a `deleted:` prefix, which frees the real one
 * while keeping the original readable in the archived row.
 */
const DELETED_SLUG_PREFIX = 'deleted:';

function parkedSlug(slug: string, id: string): string {
  return `${DELETED_SLUG_PREFIX}${id}:${slug}`.slice(0, 120);
}

/**
 * An entry may not take an address the engine or a designed page owns: a
 * `page` at `/admin`, `/api` or `/services` would either shadow the engine or
 * be shadowed by the page file. Checked here, so no caller can skip it.
 * A singleton's address is fixed by code and rendered by its own page.
 */
function assertAddressAllowed(definition: ContentTypeDefinition, slug: string): void {
  if (definition.kind === 'singleton') return;
  const path = entryPath(definition, slug);
  if (path && isReservedPath(path)) {
    throw new ContentError('הכתובת הזו שמורה למערכת או לעמוד קבוע באתר. בחרו כתובת אחרת.', 409, 'slug_reserved', { slug: 'כתובת שמורה למערכת' });
  }
}

async function assertSlugAvailable(type: string, slug: string, exceptId?: string): Promise<void> {
  const rows = await adminDb()
    .select({ id: admin.entries.id })
    .from(admin.entries)
    .where(and(eq(admin.entries.type, type), eq(admin.entries.slug, slug), isNull(admin.entries.deletedAt)))
    .limit(1);
  const found = rows[0];
  if (found && found.id !== exceptId) {
    throw new ContentError('הכתובת הזו כבר תפוסה בסוג התוכן הזה.', 409, 'slug_taken', { slug: 'הכתובת כבר בשימוש' });
  }
}

async function snapshot(entry: Entry, label: string, actor: Actor): Promise<void> {
  await adminDb().insert(admin.entryVersions).values({
    id: newId('ver'),
    entryId: entry.id,
    version: entry.version,
    snapshot: JSON.stringify({
      slug: entry.slug, title: entry.title, data: entry.data, seo: entry.seo,
      status: entry.status, sortOrder: entry.sortOrder, featured: entry.featured,
    }),
    label,
    editedBy: actor.id,
    createdAt: new Date(),
  });
}

/**
 * A relation must point at a live entry of the type the field declares. The
 * schema checks the id's shape; only the repository can check that the target
 * exists, is not deleted and is, say, a service when the field says services.
 * Without this, a link to a deleted or foreign entry is stored, then silently
 * dropped at render time — a broken reference the editor never sees.
 */
async function assertRelationsValid(definition: ContentTypeDefinition, data: Record<string, unknown>): Promise<void> {
  const relationFields = definition.fields.filter((f) => f.kind === 'relation');
  if (relationFields.length === 0) return;
  const wanted = new Map<string, Set<string>>();
  for (const field of relationFields) {
    const raw = data[field.name];
    const ids = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const id of ids) if (typeof id === 'string' && id) wanted.set(id, (wanted.get(id) ?? new Set()).add(field.name));
  }
  if (wanted.size === 0) return;
  const rows = await adminDb()
    .select({ id: admin.entries.id, type: admin.entries.type })
    .from(admin.entries)
    .where(and(inArray(admin.entries.id, [...wanted.keys()]), isNull(admin.entries.deletedAt)));
  const typeOf = new Map(rows.map((row) => [row.id, row.type]));
  const errors: Record<string, string> = {};
  for (const field of relationFields) {
    const raw = data[field.name];
    const ids = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue;
      const found = typeOf.get(id);
      if (!found) errors[field.name] = `${field.label} – אחד הפריטים המקושרים לא נמצא`;
      else if (found !== field.to) errors[field.name] = `${field.label} – אפשר לקשר רק פריטים מסוג ${requireContentType(field.to).label.plural}`;
    }
  }
  if (Object.keys(errors).length) throw new ContentError('חלק מהשדות אינם תקינים.', 422, 'validation_failed', errors);
}

export async function createEntry(
  type: string,
  input: EntryWriteInput,
  actor: Actor,
  options: { skipValidation?: boolean } = {},
): Promise<Entry> {
  const definition = requireContentType(type);
  await ensureAdminSchema();

  if (definition.maxEntries) {
    const [row] = await adminDb()
      .select({ c: sql<number>`count(*)` })
      .from(admin.entries)
      .where(and(eq(admin.entries.type, type), isNull(admin.entries.deletedAt)));
    if (Number(row?.c ?? 0) >= definition.maxEntries) {
      throw new ContentError(`אפשר ליצור עד ${definition.maxEntries} פריטים מסוג זה.`, 409, 'limit_reached');
    }
  }

  const slug = input.slug?.trim() || slugFromTitle(input.title);
  const parsed = options.skipValidation
    ? ({ ...input, slug, data: input.data } as ReturnType<typeof validate>)
    : validate(definition, { ...input, slug });
  assertAddressAllowed(definition, parsed.slug!);
  await assertSlugAvailable(type, parsed.slug!);
  if (!options.skipValidation) await assertRelationsValid(definition, parsed.data);

  const now = new Date();
  const row = {
    id: newId('ent'),
    type,
    slug: parsed.slug!,
    title: parsed.title,
    data: JSON.stringify(sanitizeData(definition.fields, parsed.data)),
    seo: JSON.stringify(parsed.seo ?? {}),
    // Every entry starts as a draft. Publishing is a separate action with its
    // own permission, and it is the only way to the published state.
    status: 'draft' as EntryStatus,
    sortOrder: parsed.sortOrder ?? (await nextSortOrder(type)),
    featured: parsed.featured ?? false,
    version: 1,
    hasUnpublishedChanges: true,
    createdBy: actor.id,
    updatedBy: actor.id,
    createdAt: now,
    updatedAt: now,
    publishedAt: null,
    deletedAt: null,
  };
  await adminDb().insert(admin.entries).values(row);
  await syncRelations(definition, row.id, parsed.data, 'admin');
  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'entry.create',
    entityType: type, entityId: row.id, changes: { slug: row.slug, title: row.title }, ipHash: actor.ipHash,
  });
  return toEntry(row as admin.AdminEntryRow);
}

export async function updateEntry(
  id: string,
  input: EntryWriteInput,
  actor: Actor,
  expectedVersion?: number,
): Promise<Entry> {
  const existing = await getEntry(id);
  if (!existing) throw new ContentError('הפריט לא נמצא.', 404, 'not_found');
  const definition = requireContentType(existing.type);

  if (expectedVersion !== undefined && expectedVersion !== existing.version) {
    throw new ContentError(
      'הפריט עודכן במקום אחר מאז שפתחת אותו. רענן את הדף כדי לראות את הגרסה העדכנית.',
      409,
      'version_conflict',
    );
  }

  const slug = definition.kind === 'singleton' ? existing.slug : (input.slug?.trim() || existing.slug);
  const parsed = validate(definition, { ...input, slug });
  if (parsed.slug !== existing.slug) {
    assertAddressAllowed(definition, parsed.slug!);
    await assertSlugAvailable(existing.type, parsed.slug!, id);
  }
  await assertRelationsValid(definition, parsed.data);

  const now = new Date();
  const next = {
    slug: parsed.slug!,
    title: parsed.title,
    data: JSON.stringify(sanitizeData(definition.fields, parsed.data)),
    seo: JSON.stringify(parsed.seo ?? existing.seo),
    sortOrder: parsed.sortOrder ?? existing.sortOrder,
    featured: parsed.featured ?? existing.featured,
    version: existing.version + 1,
    hasUnpublishedChanges: true,
    updatedBy: actor.id,
    updatedAt: now,
  };
  // The version check and the write are one statement. Checking `version` in
  // code and then writing would leave a window in which two saves both pass the
  // check and the second silently replaces the first — the lost update that
  // optimistic locking exists to prevent. Here the second save matches no row.
  const written = await adminDb()
    .update(admin.entries)
    .set(next)
    .where(and(eq(admin.entries.id, id), eq(admin.entries.version, existing.version), isNull(admin.entries.deletedAt)));
  if (Number(written.rowsAffected ?? 0) === 0) {
    throw new ContentError(
      'הפריט עודכן במקום אחר מאז שפתחת אותו. רענן את הדף כדי לראות את הגרסה העדכנית.',
      409,
      'version_conflict',
    );
  }
  // The state this save replaced, kept for history and one-click restore.
  await snapshot(existing, 'עריכה', actor);
  await syncRelations(definition, id, parsed.data, 'admin');

  // A published entry whose address changed keeps its old URL working.
  if (existing.status === 'published' && parsed.slug !== existing.slug) {
    const from = entryPath(definition, existing.slug);
    const to = entryPath(definition, parsed.slug!);
    if (from && to) await upsertRedirect(from, to, 'נוצר אוטומטית לאחר שינוי כתובת של פריט תוכן');
  }

  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'entry.update',
    entityType: existing.type, entityId: id,
    changes: { from: { slug: existing.slug, title: existing.title }, to: { slug: next.slug, title: next.title } },
    ipHash: actor.ipHash,
  });

  const updated = await getEntry(id);
  return updated!;
}

export async function entryUsage(id: string): Promise<{
  linkedEntries: Array<{ id: string; type: string; title: string }>;
  settingsGroups: string[];
  redirects: Array<{ fromPath: string; toPath: string }>;
}> {
  const existing = await getEntry(id);
  if (!existing) return { linkedEntries: [], settingsGroups: [], redirects: [] };
  await Promise.all([ensureAdminSchema(), ensurePublicSchema()]);

  const links = await adminDb().select({ fromId: admin.entryRelations.fromId })
    .from(admin.entryRelations).where(eq(admin.entryRelations.toId, id));
  const fromIds = [...new Set(links.map((item) => item.fromId))];
  const linkedRows = fromIds.length
    ? await adminDb().select({ id: admin.entries.id, type: admin.entries.type, title: admin.entries.title })
      .from(admin.entries).where(and(inArray(admin.entries.id, fromIds), isNull(admin.entries.deletedAt)))
    : [];

  const definition = requireContentType(existing.type);
  const path = entryPath(definition, existing.slug);
  const settingsRows = path
    ? await adminDb().select({ key: admin.settings.key }).from(admin.settings).where(like(admin.settings.value, `%${path}%`))
    : [];
  const redirectRows = path
    ? await publicRead().select({ fromPath: pub.redirects.fromPath, toPath: pub.redirects.toPath })
      .from(pub.redirects).where(or(eq(pub.redirects.fromPath, path), eq(pub.redirects.toPath, path)))
    : [];

  return {
    linkedEntries: linkedRows,
    settingsGroups: [...new Set(settingsRows.map((row) => settingsUsageLabel(row.key)))],
    redirects: redirectRows,
  };
}

/**
 * A settings row that mentions this page becomes a sentence someone can act on:
 * "the menus" — never a storage key.
 */
function settingsUsageLabel(key: string): string {
  const group = settingsGroups.find((item) => item.key === key);
  return group ? group.label : key;
}

/** The label of the snapshot every deletion keeps: the entry as it was, and who deleted it. */
export const DELETE_SNAPSHOT_LABEL = 'לפני מחיקה';

/**
 * Delete an entry: take it off the site and archive the working copy.
 *
 * `expectedVersion`, as in `updateEntry`, refuses to delete an entry that was
 * saved since the caller looked at it. The check is part of the statement that
 * archives the row, so a save in between cannot slip past it; the snapshot is
 * written only once the deletion happened, so a refused one leaves no trace in
 * the history.
 */
export async function deleteEntry(id: string, actor: Actor, options: { expectedVersion?: number } = {}): Promise<void> {
  const existing = await getEntry(id);
  if (!existing) throw new ContentError('הפריט לא נמצא.', 404, 'not_found');
  const definition = requireContentType(existing.type);
  if (definition.kind === 'singleton') {
    throw new ContentError('אי אפשר למחוק פריט יחידני. אפשר לערוך אותו או להסתיר אותו מהאתר.', 400, 'singleton_delete');
  }
  if (options.expectedVersion !== undefined && options.expectedVersion !== existing.version) {
    throw new ContentError('הפריט עודכן במקום אחר מאז שנבדק, ולכן לא נמחק.', 409, 'version_conflict');
  }

  await unpublishEntry(id, actor, { silent: true });
  const now = new Date();
  const written = await adminDb()
    .update(admin.entries)
    .set({
      deletedAt: now,
      status: 'archived',
      slug: parkedSlug(existing.slug, id),
      updatedBy: actor.id,
      updatedAt: now,
    })
    .where(and(eq(admin.entries.id, id), eq(admin.entries.version, existing.version), isNull(admin.entries.deletedAt)));
  if (Number(written.rowsAffected ?? 0) === 0) {
    // Saved in the moment between the read and the delete: the newer content
    // stays, as a draft (it was already taken off the site).
    throw new ContentError('הפריט עודכן במקום אחר מאז שנבדק, ולכן לא נמחק. הוא הוסר מהאתר ונשמר כטיוטה.', 409, 'version_conflict');
  }
  await snapshot(existing, DELETE_SNAPSHOT_LABEL, actor);
  await adminDb().delete(admin.entryRelations).where(eq(admin.entryRelations.fromId, id));

  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'entry.delete',
    entityType: existing.type, entityId: id, changes: { slug: existing.slug }, ipHash: actor.ipHash,
  });
}

/**
 * Bring a deleted entry back, under the same id, as a draft.
 *
 * The same id matters: other entries may still point at it, and its version
 * history continues instead of starting over. The address is the one it had
 * before deletion (kept in the snapshot every deletion writes); if another
 * entry has taken it since, nothing changes and the caller is told so.
 * Nothing is published: putting it back on the site is a separate decision.
 */
export async function restoreDeletedEntry(id: string, actor: Actor): Promise<Entry> {
  await ensureAdminSchema();
  const [row] = await adminDb()
    .select()
    .from(admin.entries)
    .where(and(eq(admin.entries.id, id), isNotNull(admin.entries.deletedAt)))
    .limit(1);
  if (!row) throw new ContentError('הפריט שנמחק לא נמצא.', 404, 'not_found');
  const definition = requireContentType(row.type);

  const [before] = await adminDb()
    .select({ snapshot: admin.entryVersions.snapshot })
    .from(admin.entryVersions)
    .where(and(eq(admin.entryVersions.entryId, id), eq(admin.entryVersions.label, DELETE_SNAPSHOT_LABEL)))
    .orderBy(desc(admin.entryVersions.createdAt))
    .limit(1);
  const remembered = before ? parseJson<{ slug?: unknown }>(before.snapshot, {}).slug : undefined;
  const parked = row.slug.startsWith(`${DELETED_SLUG_PREFIX}${id}:`) ? row.slug.slice(`${DELETED_SLUG_PREFIX}${id}:`.length) : row.slug;
  const slug = typeof remembered === 'string' && remembered ? remembered : parked;

  assertAddressAllowed(definition, slug);
  await assertSlugAvailable(row.type, slug);

  const now = new Date();
  const written = await adminDb()
    .update(admin.entries)
    .set({
      deletedAt: null,
      status: 'draft',
      slug,
      hasUnpublishedChanges: true,
      // A restored entry is a new draft: publishing it again starts a new
      // publication, and it is not mistaken for one someone took off the site.
      publishedAt: null,
      updatedBy: actor.id,
      updatedAt: now,
    })
    .where(and(eq(admin.entries.id, id), isNotNull(admin.entries.deletedAt)));
  if (Number(written.rowsAffected ?? 0) === 0) throw new ContentError('הפריט שנמחק לא נמצא.', 404, 'not_found');
  await syncRelations(definition, id, parseJson<Record<string, unknown>>(row.data, {}), 'admin');

  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'entry.restore',
    entityType: row.type, entityId: id, changes: { slug }, ipHash: actor.ipHash,
  });
  return (await getEntry(id))!;
}

/**
 * Put a type's entries in the given order.
 *
 * Order is not content: nothing new reaches visitors, so the published copies
 * take the new order immediately instead of waiting for each entry to be
 * published again one by one — which is what the list screen promises when it
 * says the order was saved. Ids that are not live entries of this type are
 * ignored rather than reported, so a stale list in a second tab cannot fail
 * the whole reorder.
 */
export async function reorderEntries(type: string, orderedIds: string[], actor: Actor): Promise<{ revalidated: string[] }> {
  const definition = requireContentType(type);
  await Promise.all([ensureAdminSchema(), ensurePublicSchema()]);
  const ids = [...new Set(orderedIds.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 80))];
  const now = new Date();
  for (const [index, id] of ids.entries()) {
    await adminDb()
      .update(admin.entries)
      .set({ sortOrder: index, updatedAt: now, updatedBy: actor.id })
      .where(and(eq(admin.entries.id, id), eq(admin.entries.type, type), isNull(admin.entries.deletedAt)));
    await publicWrite()
      .update(pub.entries)
      .set({ sortOrder: index, updatedAt: now })
      .where(and(eq(pub.entries.id, id), eq(pub.entries.type, type)));
  }
  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'entry.reorder',
    entityType: type, changes: { count: ids.length }, ipHash: actor.ipHash,
  });
  // The listing pages show the order; the entry pages do not change.
  const revalidated = await revalidateForEntry(definition, '');
  return { revalidated };
}

async function nextSortOrder(type: string): Promise<number> {
  const [row] = await adminDb()
    .select({ max: sql<number>`coalesce(max(sort_order), -1)` })
    .from(admin.entries)
    .where(eq(admin.entries.type, type));
  return Number(row?.max ?? -1) + 1;
}

export function slugFromTitle(title: string): string {
  const latin = title
    .trim()
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  // Hebrew titles produce no ASCII slug; fall back to a short stable id so the
  // editor is never blocked by transliteration rules it did not ask for.
  return /^[a-z0-9-]+$/.test(latin) && latin.length > 0 ? latin.slice(0, 80) : `item-${newId().slice(0, 8)}`;
}

// ── Versions ────────────────────────────────────────────────────────────────

export async function listVersions(entryId: string) {
  await ensureAdminSchema();
  const rows = await adminDb()
    .select({
      id: admin.entryVersions.id, version: admin.entryVersions.version,
      label: admin.entryVersions.label, editedBy: admin.entryVersions.editedBy,
      createdAt: admin.entryVersions.createdAt, snapshot: admin.entryVersions.snapshot,
    })
    .from(admin.entryVersions)
    .where(eq(admin.entryVersions.entryId, entryId))
    .orderBy(desc(admin.entryVersions.version));
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    snapshot: parseJson<EntryWriteInput>(row.snapshot, { title: '', data: {} }),
  }));
}

export async function restoreVersion(
  entryId: string,
  version: number,
  actor: Actor,
  expectedVersion?: number,
): Promise<Entry> {
  await ensureAdminSchema();
  const rows = await adminDb()
    .select()
    .from(admin.entryVersions)
    .where(and(eq(admin.entryVersions.entryId, entryId), eq(admin.entryVersions.version, version)))
    .limit(1);
  const found = rows[0];
  if (!found) throw new ContentError('הגרסה המבוקשת לא נמצאה.', 404, 'not_found');
  const snap = parseJson<EntryWriteInput & { status?: unknown }>(found.snapshot, { title: '', data: {} });
  // Restoring old *content* is a content:write action; putting a page back on
  // the live site is not. The snapshot's status is therefore dropped, and the
  // entry keeps whatever state it is in now — restoring a draft's old text
  // never publishes it, and restoring a published page's old text leaves the
  // change unpublished until someone publishes it.
  const { status: _ignored, ...content } = snap;
  void _ignored;
  return updateEntry(entryId, content, actor, expectedVersion);
}

// ── Publishing ──────────────────────────────────────────────────────────────

export interface PublishResult {
  entry: Entry;
  /** Paths whose cache was invalidated, for the UI to report. */
  revalidated: string[];
}

export async function publishEntry(id: string, actor: Actor): Promise<PublishResult> {
  const entry = await getEntry(id);
  if (!entry) throw new ContentError('הפריט לא נמצא.', 404, 'not_found');
  const definition = requireContentType(entry.type);

  // Nothing reaches the content database without passing the same validation the
  // editor applies. A draft may be incomplete; a published page may not.
  validate(definition, {
    slug: entry.slug, title: entry.title, data: entry.data, seo: entry.seo,
    sortOrder: entry.sortOrder, featured: entry.featured,
  });
  await assertRelationsValid(definition, entry.data);

  await ensurePublicSchema();
  const now = new Date();
  const publishedAt = entry.publishedAt ? new Date(entry.publishedAt) : now;

  const row = {
    id: entry.id,
    type: entry.type,
    slug: entry.slug,
    title: entry.title,
    data: JSON.stringify(entry.data),
    seo: JSON.stringify(entry.seo),
    sortOrder: entry.sortOrder,
    featured: entry.featured,
    publishedAt,
    updatedAt: now,
  };
  await publicWrite().insert(pub.entries).values(row).onConflictDoUpdate({
    target: pub.entries.id,
    set: { slug: row.slug, title: row.title, data: row.data, seo: row.seo, sortOrder: row.sortOrder, featured: row.featured, updatedAt: now },
  });
  await syncRelations(definition, entry.id, entry.data, 'public');

  await adminDb()
    .update(admin.entries)
    .set({ status: 'published', publishedAt, hasUnpublishedChanges: false, updatedAt: now, updatedBy: actor.id })
    .where(eq(admin.entries.id, id));

  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'entry.publish',
    entityType: entry.type, entityId: id, changes: { slug: entry.slug }, ipHash: actor.ipHash,
  });

  const revalidated = await revalidateForEntry(definition, entry.slug);
  const updated = await getEntry(id);
  return { entry: updated!, revalidated };
}

export async function unpublishEntry(
  id: string,
  actor: Actor,
  options: { silent?: boolean } = {},
): Promise<PublishResult> {
  const entry = await getEntry(id);
  if (!entry) throw new ContentError('הפריט לא נמצא.', 404, 'not_found');
  const definition = requireContentType(entry.type);

  await ensurePublicSchema();
  await publicWrite().delete(pub.entries).where(eq(pub.entries.id, id));
  await publicWrite().delete(pub.entryRelations).where(eq(pub.entryRelations.fromId, id));
  await adminDb()
    .update(admin.entries)
    .set({ status: 'draft', hasUnpublishedChanges: true, updatedAt: new Date(), updatedBy: actor.id })
    .where(eq(admin.entries.id, id));

  if (!options.silent) {
    await writeAudit({
      actorType: actor.type, actorId: actor.id, action: 'entry.unpublish',
      entityType: entry.type, entityId: id, changes: { slug: entry.slug }, ipHash: actor.ipHash,
    });
  }

  const revalidated = await revalidateForEntry(definition, entry.slug);
  const updated = await getEntry(id);
  return { entry: updated!, revalidated };
}

async function revalidateForEntry(definition: ContentTypeDefinition, slug: string): Promise<string[]> {
  const { revalidatePath } = await import('next/cache');
  const paths = new Set<string>(['/']);
  const path = slug ? entryPath(definition, slug) : null;
  if (path) paths.add(path);
  if (definition.route?.pattern.includes('[slug]')) {
    paths.add(definition.route.pattern.split('/[slug]')[0] || '/');
  }
  for (const p of paths) {
    try {
      revalidatePath(p);
    } catch {
      /* revalidation outside a request context (seed, script) is a no-op */
    }
  }
  return [...paths];
}

/** Publish every entry of a type that is marked published but out of date. */
export async function republishAll(actor: Actor): Promise<number> {
  await ensureAdminSchema();
  const rows = await adminDb()
    .select({ id: admin.entries.id })
    .from(admin.entries)
    .where(and(eq(admin.entries.status, 'published'), isNull(admin.entries.deletedAt)));
  for (const row of rows) await publishEntry(row.id, actor);
  return rows.length;
}

// ── Relations ───────────────────────────────────────────────────────────────

async function syncRelations(
  definition: ContentTypeDefinition,
  fromId: string,
  data: Record<string, unknown>,
  target: 'admin' | 'public',
): Promise<void> {
  const relationFields = definition.fields.filter((f) => f.kind === 'relation');
  if (relationFields.length === 0) return;

  const table = target === 'admin' ? admin.entryRelations : pub.entryRelations;
  const db = target === 'admin' ? adminDb() : publicWrite();
  await db.delete(table).where(eq(table.fromId, fromId));

  for (const field of relationFields) {
    const raw = data[field.name];
    const ids = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const values = ids
      .filter((v): v is string => typeof v === 'string' && v.length > 0)
      .map((toId, position) => ({ fromId, field: field.name, toId, position }));
    if (values.length) await db.insert(table).values(values);
  }
}

// ── Public reads (website) ──────────────────────────────────────────────────

export interface PublicListParams {
  limit?: number;
  offset?: number;
  featured?: boolean;
  sort?: 'sortOrder' | 'publishedAt' | 'title';
  dir?: 'asc' | 'desc';
}

function isMissingTable(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const message = (current as { message?: unknown }).message;
    if (typeof message === 'string' && /no such table/i.test(message)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * A content database that was never prepared has no tables. The public site
 * reads it as empty — the home page then says the site is ready for content —
 * instead of failing every page, and the admin's System screen says what to
 * do (`src/core/db/prepare.ts`). Any other error is still an error.
 */
async function orEmptyBeforeSetup<T>(read: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isMissingTable(error)) return empty;
    throw error;
  }
}

export async function listPublished(type: string, params: PublicListParams = {}): Promise<PublishedEntry[]> {
  return orEmptyBeforeSetup(() => listPublishedNow(type, params), []);
}

async function listPublishedNow(type: string, params: PublicListParams): Promise<PublishedEntry[]> {
  const definition = requireContentType(type);
  await ensurePublicReadable();
  const conditions: SQL[] = [eq(pub.entries.type, type)];
  if (params.featured !== undefined) conditions.push(eq(pub.entries.featured, params.featured));

  const sortKey = params.sort ?? (definition.admin?.sortable ? 'sortOrder' : 'publishedAt');
  const dir = params.dir ?? (sortKey === 'publishedAt' ? 'desc' : 'asc');
  const column = { sortOrder: pub.entries.sortOrder, publishedAt: pub.entries.publishedAt, title: pub.entries.title }[sortKey];

  const rows = await publicRead()
    .select()
    .from(pub.entries)
    .where(and(...conditions))
    .orderBy(dir === 'asc' ? asc(column) : desc(column))
    .limit(Math.min(params.limit ?? 100, 500))
    .offset(params.offset ?? 0);
  return rows.map(toPublished);
}

export async function getPublished(type: string, slug: string): Promise<PublishedEntry | null> {
  return orEmptyBeforeSetup(async () => {
    await ensurePublicReadable();
    const rows = await publicRead()
      .select()
      .from(pub.entries)
      .where(and(eq(pub.entries.type, type), eq(pub.entries.slug, slug)))
      .limit(1);
    return rows[0] ? toPublished(rows[0]) : null;
  }, null);
}

export async function getPublishedSingleton(type: string): Promise<PublishedEntry | null> {
  return getPublished(type, type);
}

export async function countPublished(type: string): Promise<number> {
  return orEmptyBeforeSetup(async () => {
    await ensurePublicReadable();
    const [row] = await publicRead()
      .select({ c: sql<number>`count(*)` })
      .from(pub.entries)
      .where(eq(pub.entries.type, type));
    return Number(row?.c ?? 0);
  }, 0);
}

/** Resolve a relation field into the published entries it points at. */
export async function resolveRelation(entry: PublishedEntry, field: string): Promise<PublishedEntry[]> {
  await ensurePublicReadable();
  const links = await publicRead()
    .select()
    .from(pub.entryRelations)
    .where(and(eq(pub.entryRelations.fromId, entry.id), eq(pub.entryRelations.field, field)))
    .orderBy(asc(pub.entryRelations.position));
  if (links.length === 0) return [];
  const rows = await publicRead()
    .select()
    .from(pub.entries)
    .where(inArray(pub.entries.id, links.map((l) => l.toId)));
  const byId = new Map(rows.map((r) => [r.id, toPublished(r)]));
  return links.map((l) => byId.get(l.toId)).filter((e): e is PublishedEntry => Boolean(e));
}

/**
 * Every published, routable entry — used by the sitemap. `includeHidden` also
 * returns the pages kept out of it (noindex entries, types with
 * `sitemap: false`): they are still public pages, and the browser suite's
 * inventory (`/qa/inventory`) checks them like any other.
 */
export async function allPublishedRoutes(options: { includeHidden?: boolean } = {}): Promise<Array<{ path: string; updatedAt: string; type: string; priority?: number; changeFrequency?: string }>> {
  await ensurePublicReadable();
  const { routableTypes } = await import('./registry');
  const out: Array<{ path: string; updatedAt: string; type: string; priority?: number; changeFrequency?: string }> = [];
  for (const definition of routableTypes()) {
    if (definition.route?.sitemap === false && !options.includeHidden) continue;
    const rows = await publicRead().select().from(pub.entries).where(eq(pub.entries.type, definition.name));
    for (const row of rows) {
      const seo = parseJson<EntrySeo>(row.seo, {});
      if (seo.noindex && !options.includeHidden) continue;
      const path = entryPath(definition, row.slug);
      if (!path) continue;
      out.push({
        path,
        updatedAt: row.updatedAt.toISOString(),
        type: definition.name,
        priority: definition.route?.priority,
        changeFrequency: definition.route?.changeFrequency,
      });
    }
  }
  return out;
}

// ── Redirects (used by slug changes and by the admin) ───────────────────────

/**
 * Store a permanent redirect, keeping the rule set navigable.
 *
 * A redirect table is not a list of independent rows: adding one can make an
 * existing one wrong. Renaming a page and then renaming it back is the ordinary
 * case — it leaves `/a → /b` and `/b → /a`, a 308 loop that browsers cache and
 * that takes the live page off the site entirely. Renaming twice forwards is
 * the other — it leaves `/a → /b` pointing at an address that now redirects
 * again, costing every visitor and crawler an extra hop.
 *
 * So two rules are reconciled on every write: the destination must not itself
 * redirect, and anything that used to arrive at the old address is re-pointed
 * to arrive at the new one directly.
 */
export async function upsertRedirect(fromPath: string, toPath: string, note = ''): Promise<void> {
  // The redirect table is read by the edge proxy, which will send a browser
  // wherever a row says. Nothing that could leave this origin is stored.
  const from = safeRedirectPath(fromPath);
  const to = safeRedirectPath(toPath);
  if (!from || !to || from === to) {
    throw new ContentError('הפניה חייבת להיות בין שני נתיבים באתר הזה.', 400, 'invalid_redirect');
  }
  await ensurePublicSchema();
  const now = new Date();
  const db = publicWrite();

  // The page now lives at `to`, so a rule sending visitors away from it is
  // stale — and, when it points back at `from`, is half of a loop.
  await db.delete(pub.redirects).where(eq(pub.redirects.fromPath, to));
  // Collapse chains: `X → from` becomes `X → to`, one hop instead of two.
  await db.update(pub.redirects).set({ toPath: to, updatedAt: now }).where(eq(pub.redirects.toPath, from));

  await db
    .insert(pub.redirects)
    .values({ id: newId('red'), fromPath: from, toPath: to, statusCode: 308, enabled: true, note, updatedAt: now })
    .onConflictDoUpdate({ target: pub.redirects.fromPath, set: { toPath: to, enabled: true, note, updatedAt: now } });
}

export async function listRedirects() {
  await ensurePublicReadable();
  return publicRead().select().from(pub.redirects).orderBy(asc(pub.redirects.fromPath));
}

export async function deleteRedirect(id: string): Promise<void> {
  await ensurePublicSchema();
  await publicWrite().delete(pub.redirects).where(eq(pub.redirects.id, id));
}
