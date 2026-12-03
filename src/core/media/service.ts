import 'server-only';
import { and, desc, eq, isNull, like, notLike, or, sql, type SQL } from 'drizzle-orm';
import { adminDb, ensureAdminSchema, ensurePublicReadable, ensurePublicSchema, publicRead, publicWrite } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import * as pub from '@core/db/schema/public';
import { newId } from '@core/security/crypto';
import { writeAudit } from '@core/util/audit';
import { deleteObject, privateStorageAvailable, putObject } from './storage';
import { checkUpload, extensionFor, ALLOWED_IMAGE_MIME, ALLOWED_DOCUMENT_MIME } from './upload-guard';
import { altFields } from './alt';
import type { Actor } from '@core/content/entries';
import { settingsGroups } from '@site/settings';

/**
 * The media library.
 *
 * Every uploaded file is recorded in the admin database. Public files are
 * mirrored into the content database so the website can resolve `mediaId → url,
 * alt, dimensions` in a single read, and so a change to alt text reaches the
 * live site without republishing every entry that uses the image.
 *
 * An image is meaningful (it has a description) or decorative (its alt text is
 * empty on purpose); see `./alt`. Only the admin records which: the public
 * copy of a decorative image simply has empty alt text.
 */

export interface MediaItem {
  id: string;
  url: string;
  alt: string;
  /** Empty alt text on purpose: the owner marked the image decorative. */
  decorative: boolean;
  caption: string;
  width: number | null;
  height: number | null;
  mimeType: string;
  size: number;
  originalName: string;
  folder: string;
  visibility: 'public' | 'private';
  createdAt: string;
}

function toItem(row: admin.MediaRow): MediaItem {
  return {
    id: row.id, url: row.url, alt: row.alt, decorative: row.decorative, caption: row.caption,
    width: row.width, height: row.height, mimeType: row.mimeType, size: row.size,
    originalName: row.originalName, folder: row.folder, visibility: row.visibility,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listMedia(params: {
  search?: string;
  folder?: string;
  kind?: 'image' | 'document';
  visibility?: 'public' | 'private';
  /** Only images whose description is still missing — never one marked decorative. */
  missingAlt?: boolean;
  limit?: number;
  offset?: number;
} = {}) {
  await ensureAdminSchema();
  const conditions: SQL[] = [isNull(admin.media.deletedAt)];
  if (params.folder) conditions.push(eq(admin.media.folder, params.folder));
  if (params.visibility) conditions.push(eq(admin.media.visibility, params.visibility));
  if (params.missingAlt) {
    conditions.push(eq(admin.media.alt, ''), eq(admin.media.decorative, false), like(admin.media.mimeType, 'image/%'));
  }
  if (params.kind === 'image') conditions.push(like(admin.media.mimeType, 'image/%'));
  if (params.kind === 'document') conditions.push(notLike(admin.media.mimeType, 'image/%'));
  if (params.search?.trim()) {
    const term = `%${params.search.trim().replace(/[%_]/g, '')}%`;
    const clause = or(like(admin.media.originalName, term), like(admin.media.alt, term), like(admin.media.caption, term));
    if (clause) conditions.push(clause);
  }
  const where = and(...conditions);
  const rows = await adminDb()
    .select().from(admin.media).where(where)
    .orderBy(desc(admin.media.createdAt))
    .limit(Math.min(params.limit ?? 60, 200))
    .offset(params.offset ?? 0);
  const [countRow] = await adminDb().select({ c: sql<number>`count(*)` }).from(admin.media).where(where);
  return { items: rows.map(toItem), total: Number(countRow?.c ?? 0) };
}

export async function getMedia(id: string): Promise<MediaItem | null> {
  await ensureAdminSchema();
  const rows = await adminDb().select().from(admin.media)
    .where(and(eq(admin.media.id, id), isNull(admin.media.deletedAt))).limit(1);
  return rows[0] ? toItem(rows[0]) : null;
}

/** Resolve several ids at once for the public renderer. */
export async function getPublicMedia(ids: string[]): Promise<Map<string, pub.MediaRow>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  await ensurePublicReadable();
  const rows = await publicRead().select().from(pub.media)
    .where(or(...unique.map((id) => eq(pub.media.id, id)))!);
  return new Map(rows.map((r) => [r.id, r]));
}

export interface UploadInput {
  buffer: Buffer;
  originalName: string;
  declaredMime: string;
  alt?: string;
  /** The image is decorative: stored with empty alt text, which is then not reported as missing. */
  decorative?: boolean;
  caption?: string;
  folder?: string;
  visibility?: 'public' | 'private';
}

export async function uploadMedia(input: UploadInput, actor: Actor): Promise<{ ok: true; item: MediaItem } | { ok: false; error: string }> {
  if (input.visibility === 'private' && !privateStorageAvailable()) {
    return {
      ok: false,
      error: 'לא הוגדר אחסון לקבצים פרטיים (S3_PRIVATE_BUCKET), ולכן אי אפשר להעלות קובץ פרטי. קובץ פרטי לא נשמר בדלי הציבורי. פנה למי שמתחזק את האתר.',
    };
  }
  const check = checkUpload(input.buffer, input.declaredMime, {
    allow: [...ALLOWED_IMAGE_MIME, ...ALLOWED_DOCUMENT_MIME],
  });
  if (!check.ok) return { ok: false, error: check.error! };

  await ensureAdminSchema();
  const id = newId('med');
  const visibility = input.visibility ?? 'public';
  const safeBase = input.originalName
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'file';
  // The stored key is random-first so a guessed filename never resolves.
  const key = `${new Date().getFullYear()}/${id.slice(4, 16)}-${safeBase}.${extensionFor(check.mime!)}`;

  const stored = await putObject(key, input.buffer, check.mime!, visibility);
  const now = new Date();
  const row: admin.MediaRow = {
    id,
    storageKey: key,
    url: stored.url,
    originalName: input.originalName.slice(0, 200),
    mimeType: check.mime!,
    size: input.buffer.length,
    width: check.dimensions?.width ?? null,
    height: check.dimensions?.height ?? null,
    ...altFields(check.mime!, input.decorative ? 'decorative' : 'meaningful', input.alt ?? ''),
    caption: (input.caption ?? '').slice(0, 300),
    folder: (input.folder ?? '').slice(0, 60),
    visibility,
    createdBy: actor.id,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await adminDb().insert(admin.media).values(row);
  if (visibility === 'public') await mirrorToPublic(row);

  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'media.upload',
    entityType: 'media', entityId: id,
    changes: { name: row.originalName, size: row.size, mime: row.mimeType }, ipHash: actor.ipHash,
  });
  return { ok: true, item: toItem(row) };
}

export async function updateMedia(
  id: string,
  patch: { alt?: string; decorative?: boolean; caption?: string; folder?: string },
  actor: Actor,
): Promise<MediaItem | null> {
  await ensureAdminSchema();
  const existing = await getMedia(id);
  if (!existing) return null;
  const decorative = patch.decorative ?? existing.decorative;
  const next = {
    ...altFields(existing.mimeType, decorative ? 'decorative' : 'meaningful', patch.alt ?? existing.alt),
    caption: (patch.caption ?? existing.caption).slice(0, 300),
    folder: (patch.folder ?? existing.folder).slice(0, 60),
    updatedAt: new Date(),
  };
  await adminDb().update(admin.media).set(next).where(eq(admin.media.id, id));
  const updated = await getMedia(id);
  if (updated?.visibility === 'public') {
    await ensurePublicSchema();
    await publicWrite().update(pub.media)
      .set({ alt: next.alt, caption: next.caption, updatedAt: next.updatedAt })
      .where(eq(pub.media.id, id));
    try {
      const { revalidatePath } = await import('next/cache');
      revalidatePath('/', 'layout');
    } catch { /* outside a request context */ }
  }
  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'media.update',
    entityType: 'media', entityId: id, changes: patch, ipHash: actor.ipHash,
  });
  return updated;
}

export async function deleteMedia(id: string, actor: Actor): Promise<boolean> {
  const existing = await getMedia(id);
  if (!existing) return false;
  await ensureAdminSchema();
  const rows = await adminDb().select().from(admin.media).where(eq(admin.media.id, id)).limit(1);
  const row = rows[0];
  if (!row) return false;

  await deleteObject(row.storageKey, row.visibility).catch(() => undefined);
  await adminDb().update(admin.media).set({ deletedAt: new Date() }).where(eq(admin.media.id, id));
  await ensurePublicSchema();
  await publicWrite().delete(pub.media).where(eq(pub.media.id, id));

  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'media.delete',
    entityType: 'media', entityId: id, changes: { name: row.originalName }, ipHash: actor.ipHash,
  });
  return true;
}

async function mirrorToPublic(row: admin.MediaRow): Promise<void> {
  await ensurePublicSchema();
  const value = {
    id: row.id, url: row.url, alt: row.alt, caption: row.caption,
    width: row.width, height: row.height, mimeType: row.mimeType, updatedAt: row.updatedAt,
  };
  await publicWrite().insert(pub.media).values(value).onConflictDoUpdate({ target: pub.media.id, set: value });
}

/** Which entries reference a media id — shown before deleting. */
export async function mediaUsage(id: string): Promise<Array<{ type: string; title: string; id: string }>> {
  await ensureAdminSchema();
  const rows = await adminDb()
    .select({ id: admin.entries.id, type: admin.entries.type, title: admin.entries.title })
    .from(admin.entries)
    .where(and(isNull(admin.entries.deletedAt), or(like(admin.entries.data, `%${id}%`), like(admin.entries.seo, `%${id}%`))!));
  const settingRows = await adminDb().select({ key: admin.settings.key }).from(admin.settings)
    .where(like(admin.settings.value, `%${id}%`));
  const labels = new Map<string, string>(settingsGroups.map((group) => [group.key, group.label]));
  return [
    ...rows,
    ...settingRows.map((row) => ({
      id: `settings:${row.key}`,
      type: 'settings',
      title: `הגדרות האתר – ${labels.get(row.key) ?? row.key}`,
    })),
  ];
}
