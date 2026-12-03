import 'server-only';
import { and, eq } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import { CONTENT_ACTOR } from './ownership';

/**
 * ONE RUN AT A TIME, AND A RECORD OF EACH.
 *
 * Two internal rows of the admin database's `settings` table, next to the
 * starter seed's `__seed` marker (internal keys start with `__`; no settings
 * screen, export or reader of business settings sees them):
 *
 *   • `__content_lock` — held while a run writes. A second run, from another
 *     machine or the workflow, stops instead of interleaving its writes. A run
 *     that died releases it when its lease ends.
 *   • `__content_runs` — the last runs: what each one changed. Entries need
 *     no copy here (every save keeps a version); what is kept is which entry
 *     moved from which version to which, the settings groups as they were
 *     before (settings have no history of their own), and what was removed —
 *     everything `undo` needs.
 */

export const LOCK_KEY = '__content_lock';
export const RUNS_KEY = '__content_runs';
/** Far longer than a run takes; a lock older than this belongs to a run that died. */
export const LOCK_LEASE_MS = 15 * 60_000;
/** How many runs are kept for the report and for undo. */
export const RUNS_KEPT = 20;

export interface LockState {
  runId: string;
  startedAt: string;
  expiresAt: string;
}

export type EntryChangeAction = 'created' | 'updated' | 'recreated' | 'removed' | 'published' | 'unpublished' | 'restored';

export interface EntryChange {
  kind: 'entry';
  action: EntryChangeAction;
  id: string;
  type: string;
  key: string;
  title: string;
  forced: boolean;
  /** The version before the run wrote, and after. Null when there was none. */
  versionBefore: number | null;
  versionAfter: number | null;
  /** On the site before the run, with nothing unpublished on top. */
  liveBefore: boolean;
  statusBefore: string | null;
  /** The run published it. */
  published: boolean;
}

export interface SettingsChange {
  kind: 'settings';
  action: 'updated' | 'created' | 'restored';
  group: string;
  forced: boolean;
  /** The stored group before the run, or null when nothing was stored yet. */
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
}

export interface MediaChange {
  kind: 'media';
  action: 'uploaded';
  id: string;
  file: string;
}

export type RunChange = EntryChange | SettingsChange | MediaChange;

export interface RunRecord {
  id: string;
  mode: 'add' | 'update' | 'replace' | 'undo';
  force: boolean;
  scope: string[];
  policy: 'publish' | 'draft';
  environment: string;
  planId: string;
  source: { branch?: string; commit?: string; url?: string } | null;
  startedAt: string;
  finishedAt: string;
  status: 'ok' | 'partial' | 'failed';
  undoOf?: string;
  undoneBy?: string;
  changes: RunChange[];
}

function parse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function readRow(key: string): Promise<{ value: string } | null> {
  await ensureAdminSchema();
  const [row] = await adminDb().select({ value: admin.settings.value }).from(admin.settings).where(eq(admin.settings.key, key)).limit(1);
  return row ?? null;
}

export async function readLock(): Promise<LockState | null> {
  const row = await readRow(LOCK_KEY);
  if (!row) return null;
  const value = parse<Partial<LockState>>(row.value, {});
  if (typeof value.runId !== 'string') return null;
  return { runId: value.runId, startedAt: String(value.startedAt ?? ''), expiresAt: String(value.expiresAt ?? '') };
}

/**
 * Take the lock, or report who holds it. Taking it is one insert that does
 * nothing when the row exists; taking over a dead run's lock is one update
 * that matches only the value just read — two runs racing for it cannot both win.
 */
export async function acquireLock(runId: string, now = new Date()): Promise<{ ok: true } | { ok: false; holder: LockState }> {
  await ensureAdminSchema();
  const value = JSON.stringify({ runId, startedAt: now.toISOString(), expiresAt: new Date(now.getTime() + LOCK_LEASE_MS).toISOString() });
  const inserted = await adminDb().insert(admin.settings)
    .values({ key: LOCK_KEY, value, updatedBy: CONTENT_ACTOR.id, updatedAt: now })
    .onConflictDoNothing();
  if (Number(inserted.rowsAffected ?? 0) === 1) return { ok: true };

  const row = await readRow(LOCK_KEY);
  const holder = parse<Partial<LockState>>(row?.value, {});
  const expired = !holder.expiresAt || Number.isNaN(Date.parse(holder.expiresAt)) || Date.parse(holder.expiresAt) <= now.getTime();
  if (row && expired) {
    const taken = await adminDb().update(admin.settings)
      .set({ value, updatedBy: CONTENT_ACTOR.id, updatedAt: now })
      .where(and(eq(admin.settings.key, LOCK_KEY), eq(admin.settings.value, row.value)));
    if (Number(taken.rowsAffected ?? 0) === 1) return { ok: true };
  }
  const current = await readLock();
  return { ok: false, holder: current ?? { runId: String(holder.runId ?? '?'), startedAt: String(holder.startedAt ?? ''), expiresAt: String(holder.expiresAt ?? '') } };
}

/** Release the lock this run holds; never another run's. */
export async function releaseLock(runId: string): Promise<void> {
  const row = await readRow(LOCK_KEY);
  if (!row || parse<Partial<LockState>>(row.value, {}).runId !== runId) return;
  await adminDb().delete(admin.settings).where(and(eq(admin.settings.key, LOCK_KEY), eq(admin.settings.value, row.value)));
}

export async function readRuns(): Promise<RunRecord[]> {
  const row = await readRow(RUNS_KEY);
  const runs = parse<unknown>(row?.value, []);
  return Array.isArray(runs) ? (runs as RunRecord[]) : [];
}

export async function findRun(id: string): Promise<RunRecord | null> {
  const runs = await readRuns();
  if (id === 'last') return runs.find((run) => run.mode !== 'undo' && !run.undoneBy && run.changes.length > 0) ?? null;
  return runs.find((run) => run.id === id) ?? null;
}

/** Add or replace a run in the record, newest first, keeping the last few. Called while holding the lock. */
export async function saveRun(record: RunRecord, patch?: { id: string; undoneBy: string }): Promise<void> {
  const runs = (await readRuns()).filter((run) => run.id !== record.id);
  if (patch) {
    const target = runs.find((run) => run.id === patch.id);
    if (target) target.undoneBy = patch.undoneBy;
  }
  const value = JSON.stringify([record, ...runs].slice(0, RUNS_KEPT));
  const now = new Date();
  await adminDb().insert(admin.settings)
    .values({ key: RUNS_KEY, value, updatedBy: CONTENT_ACTOR.id, updatedAt: now })
    .onConflictDoUpdate({ target: admin.settings.key, set: { value, updatedBy: CONTENT_ACTOR.id, updatedAt: now } });
}
