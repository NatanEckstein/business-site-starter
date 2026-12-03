import 'server-only';
import { inArray } from 'drizzle-orm';
import { adminDb } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import { DELETE_SNAPSHOT_LABEL, type Actor } from '../entries';

/**
 * WHO OWNS AN ENTRY'S CONTENT: the code, or a person in the admin.
 *
 * The answer comes from what the engine already keeps, with no new column:
 *
 *   • `created_by` on the entry — who made it;
 *   • the version history (`entry_versions`) — every save keeps the state it
 *     replaced, with `edited_by` naming who saved. Saves are the only way
 *     content changes, and the scheduled maintenance never deletes versions,
 *     so this record is complete for the life of the site.
 *
 * Not `updated_by`: publishing, unpublishing and reordering set it too, without
 * changing a word, so it would make every entry the owner merely published look
 * edited. And not the audit log: maintenance deletes it after two years.
 *
 * The owner of the content is whoever made the last change to it. A save that
 * changed nothing (opened, saved as it was) is not a change. So:
 *
 *   • created by code, never changed in the admin   → code: free to update;
 *   • created by code, then changed in the admin    → admin: protected;
 *   • created in the admin                          → admin: protected;
 *   • overwritten deliberately by code (`--force`)  → code again, until the
 *     next change in the admin.
 *
 * `seed` is this loader. `system` is the actor the starter seed, the singleton
 * scaffold and the test fixtures used before it existed: none of them is a
 * person, so content they wrote counts as the code's.
 */

/** The identity every write of the content loader carries: in the history, the audit log and `updated_by`. */
export const CONTENT_ACTOR: Actor = { id: 'seed', type: 'system' };

export const CODE_ACTOR_IDS: ReadonlySet<string> = new Set(['seed', 'system']);

/**
 * The identity `undo` writes a settings group with when it gives back what
 * the owner had saved. Not a code actor: the group is the owner's again, and
 * protected again. (Entries need no such thing: their history says whose
 * content came back.)
 */
export const RESTORE_ACTOR: Actor = { id: 'content-undo', type: 'system' };

export function isCodeActor(id: string | null | undefined): boolean {
  return Boolean(id) && CODE_ACTOR_IDS.has(id!);
}

export interface VersionRow {
  entryId: string;
  version: number;
  editedBy: string;
  label: string;
  createdAt: Date;
  snapshot: string;
}

export interface Ownership {
  owner: 'code' | 'admin';
  /** Actor id of the last change: an admin's e-mail, `seed`, `system`. */
  by: string;
  at: string;
  /** The last change was the creation itself, or a later save. */
  how: 'created' | 'edited';
}

export interface Deletion {
  by: string;
  at: string;
  byCode: boolean;
}

interface ContentState {
  slug: unknown;
  title: unknown;
  data: unknown;
  seo: unknown;
  featured: unknown;
}

function parse(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** JSON with sorted keys: two equal values always print the same. */
export function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]));
  }
  return value;
}

/**
 * The content of a state, for "did this save change anything". The order in a
 * list is left out: reordering is not a save, so the current row may have
 * moved since the last one without anyone changing its content.
 */
function contentOf(state: Record<string, unknown>): string {
  const pick: ContentState = {
    slug: state.slug ?? '',
    title: state.title ?? '',
    data: typeof state.data === 'string' ? parse(state.data) : (state.data ?? {}),
    seo: typeof state.seo === 'string' ? parse(state.seo) : (state.seo ?? {}),
    featured: Boolean(state.featured),
  };
  return canonical(pick);
}

/** One query for the history of many entries. */
export async function loadVersions(ids: string[]): Promise<Map<string, VersionRow[]>> {
  const out = new Map<string, VersionRow[]>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    if (chunk.length === 0) continue;
    const rows = await adminDb()
      .select({
        entryId: admin.entryVersions.entryId,
        version: admin.entryVersions.version,
        editedBy: admin.entryVersions.editedBy,
        label: admin.entryVersions.label,
        createdAt: admin.entryVersions.createdAt,
        snapshot: admin.entryVersions.snapshot,
      })
      .from(admin.entryVersions)
      .where(inArray(admin.entryVersions.entryId, chunk));
    for (const row of rows) {
      const list = out.get(row.entryId) ?? [];
      list.push(row);
      out.set(row.entryId, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.version - b.version || a.createdAt.getTime() - b.createdAt.getTime());
  return out;
}

/**
 * Who made the last change to the content of this entry.
 *
 * A save that brings back content the entry already had — a version restored
 * in the admin, a run undone — gives it back to whoever wrote that content in
 * the first place: undoing a forced overwrite returns the owner's text *and*
 * its protection, and restoring the code's text makes it the code's again.
 */
export function entryOwnership(row: admin.AdminEntryRow, versions: VersionRow[]): Ownership {
  const byVersion = new Map<number, VersionRow>();
  for (const version of versions) {
    // Two rows can share a number (the snapshot before a deletion, and the
    // first save after a restore): they hold the same state.
    if (!byVersion.has(version.version) || version.label !== DELETE_SNAPSHOT_LABEL) byVersion.set(version.version, version);
  }
  const current = contentOf(row as unknown as Record<string, unknown>);
  // What the entry held right after the save that left `version`: the next
  // snapshot (each save keeps the state it replaced), or the row itself.
  const stateAfter = (version: number): string => {
    const next = byVersion.get(version + 1);
    return next ? contentOf(parse(next.snapshot)) : current;
  };

  const saves = versions.filter((version) => version.label !== DELETE_SNAPSHOT_LABEL);
  let ownership: Ownership = {
    owner: isCodeActor(row.createdBy) ? 'code' : 'admin',
    by: row.createdBy,
    at: row.createdAt.toISOString(),
    how: 'created',
  };
  const authors = new Map<string, Ownership>();
  const first = byVersion.get(1);
  authors.set(first ? contentOf(parse(first.snapshot)) : current, ownership);
  for (const save of saves) {
    const after = stateAfter(save.version);
    if (contentOf(parse(save.snapshot)) === after) continue;
    const earlier = authors.get(after);
    ownership = earlier ?? {
      owner: isCodeActor(save.editedBy) ? 'code' : 'admin',
      by: save.editedBy,
      at: save.createdAt.toISOString(),
      how: 'edited',
    };
    if (!earlier) authors.set(after, ownership);
  }
  return ownership;
}

/**
 * Who deleted a deleted entry: the snapshot every deletion writes names them.
 * Once anyone deleted it in the admin, it stays deleted-in-the-admin — also
 * after the code brought it back with force and that was undone.
 */
export function deletionOf(row: admin.AdminEntryRow, versions: VersionRow[]): Deletion | null {
  if (!row.deletedAt) return null;
  const deletions = versions.filter((version) => version.label === DELETE_SNAPSHOT_LABEL);
  const byPerson = [...deletions].reverse().find((version) => !isCodeActor(version.editedBy));
  const last = byPerson ?? deletions[deletions.length - 1];
  const by = last?.editedBy || row.updatedBy;
  return { by, at: (last?.createdAt ?? row.deletedAt).toISOString(), byCode: !byPerson && isCodeActor(by) };
}

/** Every address the entry has had: its current one and the one in each snapshot. */
export function addressesOf(row: admin.AdminEntryRow, versions: VersionRow[]): Set<string> {
  const out = new Set<string>();
  if (!row.deletedAt) out.add(row.slug);
  for (const version of versions) {
    const slug = parse(version.snapshot).slug;
    if (typeof slug === 'string' && slug) out.add(slug);
  }
  return out;
}

/**
 * A singleton the engine created with its defaults when someone first opened
 * it, never saved since: it holds no content yet, so loading content into it
 * is adding, not overwriting.
 */
export function isUntouchedScaffold(row: admin.AdminEntryRow, versions: VersionRow[], defaults: { title: string; data: Record<string, unknown> }): boolean {
  if (!isCodeActor(row.createdBy) || row.version !== 1 || versions.length > 0) return false;
  return row.title === defaults.title && canonical(parse(row.data)) === canonical(defaults.data);
}
