import 'server-only';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { adminDb } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import { newId } from '@core/security/crypto';
import { uploadMedia } from '@core/media/service';
import { settingsGroups, siteSettingsDefaults } from '@site/settings';
import {
  ContentError, createEntry, deleteEntry, getEntry, publishEntry, restoreDeletedEntry, restoreVersion, unpublishEntry,
  updateEntry, type EntryWriteInput,
} from '../entries';
import { saveSettingsGroup } from '../settings';
import { getContentType, requireContentType } from '../registry';
import type { SiteContent } from './declare';
import { CONTENT_ACTOR, RESTORE_ACTOR, canonical } from './ownership';
import {
  SyncError, decide, entryKey, planContent, resolveFields, resolvePublishPolicy, resolveSeo,
  type Decision, type Environment, type Outcome, type Plan, type PlanItem, type PlanOptions, type PublishPolicy,
  type PublishRequest, type Resolver, type SyncMode, type Walk,
} from './plan';
import {
  acquireLock, findRun, releaseLock, saveRun, type EntryChange, type RunChange, type RunRecord, type SettingsChange,
} from './runs';

/**
 * APPLYING A PLAN.
 *
 * Every write goes through the content engine — `createEntry`, `updateEntry`,
 * `publishEntry`, `deleteEntry`, `saveSettingsGroup`, `uploadMedia` — with the
 * loader's own actor (`seed`), so validation, sanitising, relations, redirects
 * on a changed address, the version history and the audit log are exactly what
 * an edit in the admin gets. A forced overwrite is a save like any other: the
 * owner's version stays in the history and can be restored.
 *
 * Three guards keep an edit made in the meantime from being overwritten:
 *
 *   1. the lock: no other run writes at the same time;
 *   2. the plan id: an apply given the id a check showed stops if anything
 *      in its scope changed since — required for `force` outside development;
 *   3. the version: each write carries the version the plan saw, so a save
 *      that lands in the moment between plan and write is refused (reported
 *      as a conflict), never overwritten.
 */

export interface ApplyOptions extends PlanOptions {
  mode: Exclude<SyncMode, 'check'>;
  force?: boolean;
  publish?: PublishRequest;
  /** The plan id a check reported. The run stops if the state it describes changed. */
  expectPlan?: string;
  source?: RunRecord['source'];
}

export type ResultOutcome =
  | 'created' | 'updated' | 'recreated' | 'published' | 'removed' | 'restored' | 'unpublished'
  | 'unchanged' | 'exists' | 'protected' | 'deleted-in-admin' | 'deferred' | 'in-use' | 'not-in-code' | 'invalid'
  | 'conflict' | 'failed';

export interface ItemResult {
  key: string;
  kind: 'entry' | 'settings';
  label: string;
  outcome: ResultOutcome;
  forced: boolean;
  /** The entry was published by this run. */
  published: boolean;
  reason: string;
  warnings: string[];
}

export interface MediaResult {
  file: string;
  /** `waiting`: no file storage that reaches the site here; the fields that use it were held as they were. */
  outcome: 'uploaded' | 'reused' | 'failed' | 'waiting';
  id: string | null;
  reason: string;
}

export interface RunResult {
  runId: string | null;
  planId: string;
  mode: SyncMode | 'undo';
  force: boolean;
  policy: PublishPolicy;
  policyReason: string;
  environment: Environment;
  scope: string[];
  items: ItemResult[];
  media: MediaResult[];
  notes: string[];
  status: 'ok' | 'partial' | 'failed';
  startedAt: string;
  finishedAt: string;
  undoOf?: string;
}

const PAST: Partial<Record<Outcome, ResultOutcome>> = {
  create: 'created', update: 'updated', recreate: 'recreated', publish: 'published', remove: 'removed',
};

function message(error: unknown): string {
  if (error instanceof ContentError) {
    const details = error.details ? Object.entries(error.details).map(([k, v]) => `${k}: ${v}`).join(' · ') : '';
    return details ? `${error.message} (${details})` : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

function isConflict(error: unknown): boolean {
  return error instanceof ContentError && error.code === 'version_conflict';
}

function shortRunId(): string {
  return newId('run').slice(0, 14);
}

/** Plan, check the plan id, decide and write — holding the lock throughout. */
export async function applyContent(content: SiteContent, options: ApplyOptions): Promise<RunResult> {
  const force = Boolean(options.force);
  if (force && options.environment !== 'development' && !options.expectPlan) {
    throw new SyncError(
      'עקיפת ההגנה (force) מחוץ לסביבת הפיתוח דורשת את מזהה התכנית מבדיקה מקדימה: הריצו check, עברו על הדוח, והריצו שוב עם המזהה שהוא מציג (--plan).',
      'plan_required',
    );
  }
  const runId = shortRunId();
  const lock = await acquireLock(runId);
  if (!lock.ok) {
    throw new SyncError(
      `ריצה אחרת של טעינת התוכן פעילה (${lock.holder.runId}, מאז ${lock.holder.startedAt.slice(0, 16).replace('T', ' ')}). המתינו לסיומה; אם היא נקטעה, הנעילה תשתחרר ב-${lock.holder.expiresAt.slice(0, 16).replace('T', ' ')} (UTC).`,
      'locked',
    );
  }
  try {
    const plan = await planContent(content, options);
    if (options.expectPlan && options.expectPlan.trim().toLowerCase() !== plan.id) {
      throw new SyncError(
        `התוכן השתנה מאז הבדיקה המקדימה – במסד או בקוד – ולכן לא נכתב דבר. מזהה התכנית בבדיקה: ${options.expectPlan}, ועכשיו: ${plan.id}. הריצו check שוב ועברו על הדוח החדש.`,
        'plan_changed',
      );
    }
    if (plan.problems.length) {
      throw new SyncError(`ההצהרה או הטווח אינם תקינים, ולכן לא נכתב דבר:\n${plan.problems.map((p) => `- ${p}`).join('\n')}`, 'declaration');
    }
    const { policy, reason } = resolvePublishPolicy(options.publish ?? 'auto', options.environment, plan.launched);
    const decisions = decide(plan, { mode: options.mode, force, policy });
    return await executePlan(plan, decisions, {
      runId, mode: options.mode, force, policy, policyReason: reason, environment: options.environment,
      source: options.source ?? null,
    });
  } finally {
    await releaseLock(runId);
  }
}

export interface ExecuteContext {
  runId: string;
  mode: Exclude<SyncMode, 'check'>;
  force: boolean;
  policy: PublishPolicy;
  policyReason: string;
  environment: Environment;
  source: RunRecord['source'];
}

/**
 * Write what the decisions say. Exported for the tests, which put an edit
 * between the plan and the write; `applyContent` is the way in otherwise.
 */
export async function executePlan(plan: Plan, decisions: Decision[], ctx: ExecuteContext): Promise<RunResult> {
  const startedAt = new Date().toISOString();
  const changes: RunChange[] = [];
  const results = new Map<string, ItemResult>();
  const setResult = (item: PlanItem, outcome: ResultOutcome, reason: string, extra: Partial<ItemResult> = {}) => {
    results.set(item.key, {
      key: item.key, kind: item.kind, label: item.label, outcome, reason,
      forced: false, published: false, warnings: [...item.warnings], ...extra,
    });
  };
  for (const decision of decisions) {
    if (decision.action === 'none') setResult(decision.item, PAST[decision.outcome] ?? (decision.outcome as ResultOutcome), decision.reason);
  }

  const writing = decisions.filter((d) => d.action !== 'none');
  const needsFiles = new Set(writing.filter((d) => d.action !== 'remove' && d.action !== 'publish').flatMap((d) => d.item.media));

  // ── 1. Files ──
  const mediaResults: MediaResult[] = [];
  const mediaIds = new Map<string, string>();
  const failedMedia = new Map<string, string>();
  for (const media of plan.media) {
    if (media.existingId) {
      mediaIds.set(media.file, media.existingId);
      if (needsFiles.has(media.file)) mediaResults.push({ file: media.file, outcome: 'reused', id: media.existingId, reason: 'כבר בספריית המדיה' });
      continue;
    }
    if (!needsFiles.has(media.file)) continue;
    if (media.waiting) {
      mediaResults.push({ file: media.file, outcome: 'waiting', id: null, reason: media.waiting });
      continue;
    }
    if (media.problem) {
      failedMedia.set(media.file, media.problem);
      mediaResults.push({ file: media.file, outcome: 'failed', id: null, reason: media.problem });
      continue;
    }
    try {
      const uploaded = await uploadMedia({
        buffer: readFileSync(media.absolute),
        originalName: path.basename(media.file),
        declaredMime: media.mime!,
        alt: media.options.decorative ? '' : media.options.alt,
        decorative: media.options.decorative,
        caption: media.options.caption,
        folder: media.options.folder,
      }, CONTENT_ACTOR);
      if (!uploaded.ok) throw new Error(uploaded.error);
      mediaIds.set(media.file, uploaded.item.id);
      changes.push({ kind: 'media', action: 'uploaded', id: uploaded.item.id, file: media.file });
      mediaResults.push({ file: media.file, outcome: 'uploaded', id: uploaded.item.id, reason: '' });
    } catch (error) {
      failedMedia.set(media.file, message(error));
      mediaResults.push({ file: media.file, outcome: 'failed', id: null, reason: message(error) });
    }
  }

  // Ids of entries, by key: what the plan saw live, then what this run creates.
  const ids = new Map<string, string>();
  for (const item of plan.items) {
    if (item.kind === 'entry' && item.entryId && !item.deletion && item.state !== 'missing') ids.set(item.key, item.entryId);
    if (item.kind === 'entry' && item.entryId && item.scaffold) ids.set(item.key, item.entryId);
  }
  const outsideIds = await lookupOutside(plan, ids);
  const dropped = new Map<string, string[]>();
  const writeResolver = (item: PlanItem): Resolver => ({
    ref(type, slug) {
      const definition = getContentType(type);
      const key = definition ? entryKey(definition, slug) : `${type}/${slug}`;
      const id = ids.get(key) ?? outsideIds.get(key) ?? null;
      if (!id) dropped.set(item.key, [...(dropped.get(item.key) ?? []), key]);
      return id;
    },
    media: (file) => mediaIds.get(file) ?? null,
  });
  const fileFailure = (item: PlanItem) => item.media.map((file) => failedMedia.get(file)).find(Boolean);

  // ── 2. Settings ──
  for (const decision of writing.filter((d) => d.item.kind === 'settings')) {
    const item = decision.item;
    const failure = fileFailure(item);
    if (failure) {
      setResult(item, 'failed', failure);
      continue;
    }
    try {
      const [row] = await adminDb().select({ updatedAt: admin.settings.updatedAt }).from(admin.settings).where(eq(admin.settings.key, item.group!)).limit(1);
      if ((row?.updatedAt.toISOString() ?? null) !== item.storedAt) {
        setResult(item, 'conflict', 'ההגדרות נשמרו במקום אחר מאז הבדיקה; לא שונו');
        continue;
      }
      const walk: Walk = { refs: [], media: [], problems: [] };
      const fields = settingsGroups.find((g) => g.key === item.group)!.fields;
      const values = resolveFields(fields, item.values ?? {}, writeResolver(item), walk, '');
      const after = await saveSettingsGroup(item.group!, values, CONTENT_ACTOR);
      changes.push({ kind: 'settings', action: item.stored ? 'updated' : 'created', group: item.group!, forced: decision.forced, before: item.stored, after });
      setResult(item, item.stored ? 'updated' : 'created', decision.reason, { forced: decision.forced });
    } catch (error) {
      setResult(item, 'failed', message(error));
    }
  }

  // ── 3. Entries, a link's target before the entry that links to it ──
  const entryWrites = writing.filter((d) => d.item.kind === 'entry' && (d.action === 'create' || d.action === 'update' || d.action === 'recreate'));
  const pendingKeys = new Set(entryWrites.filter((d) => d.action !== 'update').map((d) => d.item.key));
  const ordered: Decision[] = [];
  const done = new Set<string>();
  let remaining = [...entryWrites];
  while (remaining.length) {
    const ready = remaining.filter((d) => d.item.refs.every((key) => key === d.item.key || !pendingKeys.has(key) || done.has(key)));
    const batch = ready.length ? ready : [remaining[0]!];
    for (const d of batch) {
      ordered.push(d);
      done.add(d.item.key);
    }
    remaining = remaining.filter((d) => !batch.includes(d));
  }
  const fixups: Decision[] = [];
  const written = new Map<string, { id: string; versionBefore: number | null }>();

  for (const decision of ordered) {
    const item = decision.item;
    const failure = fileFailure(item);
    if (failure) {
      setResult(item, 'failed', failure);
      continue;
    }
    try {
      const definition = requireContentType(item.type!);
      dropped.delete(item.key);
      const input = resolveInput(item, writeResolver(item));
      const cycle = (dropped.get(item.key) ?? []).some((key) => pendingKeys.has(key) && !written.has(key));
      let entryId: string;
      if (decision.action === 'create' && !item.scaffold) {
        entryId = (await createEntry(definition.name, input, CONTENT_ACTOR)).id;
      } else {
        if (decision.action === 'recreate') await restoreDeletedEntry(item.entryId!, CONTENT_ACTOR);
        entryId = (await updateEntry(item.entryId!, input, CONTENT_ACTOR, item.version!)).id;
      }
      ids.set(item.key, entryId);
      written.set(item.key, { id: entryId, versionBefore: decision.action === 'create' && !item.scaffold ? null : item.version });
      if (cycle) fixups.push(decision);
      else await finishEntry(decision, entryId);
    } catch (error) {
      setResult(item, isConflict(error) ? 'conflict' : 'failed', isConflict(error)
        ? 'נשמר במקום אחר בין הבדיקה לכתיבה; לא נדרס'
        : message(error), { forced: decision.forced });
    }
  }
  for (const decision of fixups) {
    // Two entries that link to each other: the second pass adds the link the first could not.
    try {
      const item = decision.item;
      const id = written.get(item.key)!.id;
      const current = await getEntry(id);
      dropped.delete(item.key);
      await updateEntry(id, resolveInput(item, writeResolver(item)), CONTENT_ACTOR, current!.version);
      await finishEntry(decision, id);
    } catch (error) {
      setResult(decision.item, isConflict(error) ? 'conflict' : 'failed', message(error), { forced: decision.forced });
    }
  }

  async function finishEntry(decision: Decision, entryId: string): Promise<void> {
    const item = decision.item;
    let published = false;
    if (decision.publish) {
      await publishEntry(entryId, CONTENT_ACTOR);
      published = true;
    }
    const entry = await getEntry(entryId);
    const outcome: ResultOutcome = decision.action === 'recreate' ? 'recreated' : decision.action === 'create' ? 'created' : 'updated';
    const warnings = (dropped.get(item.key) ?? []).map((key) => `הקישור ל-${key} הושמט: הפריט לא קיים במסד.`);
    changes.push({
      kind: 'entry', action: outcome === 'created' && item.scaffold ? 'updated' : outcome as EntryChange['action'],
      id: entryId, type: item.type!, key: item.key, title: entry?.title ?? item.label, forced: decision.forced,
      versionBefore: written.get(item.key)?.versionBefore ?? null, versionAfter: entry?.version ?? null,
      liveBefore: item.status === 'published' && !item.hasUnpublishedChanges && item.state !== 'deleted',
      statusBefore: item.state === 'missing' && !item.scaffold ? null : item.status, published,
    });
    setResult(item, outcome, decision.reason, { forced: decision.forced, published, warnings: [...item.warnings, ...warnings] });
  }

  // ── 4. Publishing what is already as the code wants it ──
  for (const decision of writing.filter((d) => d.action === 'publish')) {
    const item = decision.item;
    try {
      const entry = await getEntry(item.entryId!);
      if (!entry || entry.version !== item.version) {
        setResult(item, 'conflict', 'נשמר במקום אחר מאז הבדיקה; לא פורסם');
        continue;
      }
      await publishEntry(item.entryId!, CONTENT_ACTOR);
      changes.push({
        kind: 'entry', action: 'published', id: item.entryId!, type: item.type!, key: item.key, title: item.label,
        forced: decision.forced, versionBefore: item.version, versionAfter: item.version,
        liveBefore: false, statusBefore: item.status, published: true,
      });
      setResult(item, 'published', decision.reason, { forced: decision.forced, published: true });
    } catch (error) {
      setResult(item, 'failed', message(error), { forced: decision.forced });
    }
  }

  // ── 5. Removing what the code no longer has ──
  for (const decision of writing.filter((d) => d.action === 'remove')) {
    const item = decision.item;
    try {
      await deleteEntry(item.entryId!, CONTENT_ACTOR, { expectedVersion: item.version! });
      changes.push({
        kind: 'entry', action: 'removed', id: item.entryId!, type: item.type!, key: item.key, title: item.label,
        forced: decision.forced, versionBefore: item.version, versionAfter: item.version,
        liveBefore: item.status === 'published' && !item.hasUnpublishedChanges, statusBefore: item.status, published: false,
      });
      setResult(item, 'removed', decision.reason, { forced: decision.forced });
    } catch (error) {
      setResult(item, isConflict(error) ? 'conflict' : 'failed', isConflict(error) ? 'נשמר במקום אחר מאז הבדיקה; לא הוסר' : message(error), { forced: decision.forced });
    }
  }

  const items = plan.items.map((item) => results.get(item.key)).filter((r): r is ItemResult => Boolean(r));
  const troubled = items.some((r) => r.outcome === 'conflict' || r.outcome === 'failed') || mediaResults.some((m) => m.outcome === 'failed');
  const result: RunResult = {
    runId: changes.length ? ctx.runId : null,
    planId: plan.id, mode: ctx.mode, force: ctx.force, policy: ctx.policy, policyReason: ctx.policyReason,
    environment: ctx.environment, scope: plan.scope, items, media: mediaResults, notes: plan.notes,
    status: troubled ? (changes.length ? 'partial' : 'failed') : 'ok',
    startedAt, finishedAt: new Date().toISOString(),
  };
  if (changes.length) {
    await saveRun({
      id: ctx.runId, mode: ctx.mode, force: ctx.force, scope: plan.scope, policy: ctx.policy, environment: ctx.environment,
      planId: plan.id, source: ctx.source, startedAt, finishedAt: result.finishedAt, status: result.status, changes,
    });
  }
  return result;
}

/** The declared entry with its links and files as ids. */
function resolveInput(item: PlanItem, resolver: Resolver): EntryWriteInput {
  const definition = requireContentType(item.type!);
  const walk: Walk = { refs: [], media: [], problems: [] };
  const desired = item.desired!;
  return {
    slug: desired.slug,
    title: desired.title,
    data: resolveFields(definition.fields, desired.data, resolver, walk, ''),
    seo: resolveSeo(desired.seo, resolver, walk),
    featured: desired.featured,
    ...(desired.sortOrder !== undefined ? { sortOrder: desired.sortOrder } : {}),
  };
}

/** Links to entries outside the declaration (an owner's blog post, say), looked up once. */
async function lookupOutside(plan: Plan, known: Map<string, string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const declared = new Set(plan.items.filter((i) => i.declared).map((i) => i.key));
  const wanted = new Set(plan.items.flatMap((i) => i.refs).filter((key) => !known.has(key) && !declared.has(key)));
  for (const key of wanted) {
    const [type, slug] = key.includes('/') ? key.split('/') : [key, key];
    const [row] = await adminDb().select({ id: admin.entries.id }).from(admin.entries)
      .where(and(eq(admin.entries.type, type!), eq(admin.entries.slug, slug!), isNull(admin.entries.deletedAt))).limit(1);
    if (row) out.set(key, row.id);
  }
  return out;
}

// ── Undo ────────────────────────────────────────────────────────────────────

export interface UndoOptions {
  environment: Environment;
  force?: boolean;
  source?: RunRecord['source'];
}

/**
 * Put back what one run changed, newest change first: entries to the version
 * before the run (a new save, so the run's own version stays in the history),
 * removed entries back as they were, settings groups to their earlier values,
 * and the site as it was — what was published goes back on, what the run put
 * on comes off. Anything changed again since the run is left alone and
 * reported, unless `force`. Uploaded files stay in the library.
 */
export async function undoRun(runRef: string, options: UndoOptions): Promise<RunResult> {
  const force = Boolean(options.force);
  const runId = shortRunId();
  const lock = await acquireLock(runId);
  if (!lock.ok) throw new SyncError(`ריצה אחרת של טעינת התוכן פעילה (${lock.holder.runId}). המתינו לסיומה.`, 'locked');
  try {
    const run = await findRun(runRef.trim());
    if (!run) throw new SyncError(`לא נמצאה ריצה בשם "${runRef}" ברשימת הריצות האחרונות של הסביבה הזו.`, 'not_found');
    if (run.mode === 'undo') throw new SyncError(`הריצה ${run.id} היא עצמה ביטול. כדי להחזיר את התוכן מהקוד, הריצו שוב את הטעינה (update).`, 'undo_of_undo');
    if (run.undoneBy && !force) throw new SyncError(`הריצה ${run.id} כבר בוטלה (${run.undoneBy}). לביטול נוסף: force.`, 'already_undone');
    if (run.environment !== options.environment) {
      throw new SyncError(`הריצה ${run.id} נרשמה בסביבת ${run.environment}, וההרצה עכשיו בסביבת ${options.environment}.`, 'wrong_environment');
    }

    const startedAt = new Date().toISOString();
    const changes: RunChange[] = [];
    const items: ItemResult[] = [];
    const result = (key: string, kind: 'entry' | 'settings', label: string, outcome: ResultOutcome, reason: string, forced = false) => {
      items.push({ key, kind, label, outcome, reason, forced, published: false, warnings: [] });
    };

    for (const change of [...run.changes].reverse()) {
      if (change.kind === 'media') continue;
      if (change.kind === 'settings') {
        await undoSettings(change, force, changes, result);
        continue;
      }
      await undoEntry(change, force, changes, result);
    }

    const finishedAt = new Date().toISOString();
    const troubled = items.some((i) => i.outcome === 'conflict' || i.outcome === 'failed');
    const status: RunRecord['status'] = troubled ? (changes.length ? 'partial' : 'failed') : 'ok';
    if (changes.length) {
      await saveRun({
        id: runId, mode: 'undo', force, scope: run.scope, policy: run.policy, environment: options.environment, planId: run.planId,
        source: options.source ?? null, startedAt, finishedAt, status, undoOf: run.id, changes,
      }, { id: run.id, undoneBy: runId });
    }
    const uploaded = run.changes.filter((c) => c.kind === 'media').length;
    return {
      runId: changes.length ? runId : null, planId: run.planId, mode: 'undo', force, policy: run.policy, policyReason: '',
      environment: options.environment, scope: run.scope, items, media: [],
      notes: uploaded ? [`${uploaded} קבצים שהריצה העלתה נשארו בספריית המדיה.`] : [],
      status, startedAt, finishedAt, undoOf: run.id,
    };
  } finally {
    await releaseLock(runId);
  }
}

type Report = (key: string, kind: 'entry' | 'settings', label: string, outcome: ResultOutcome, reason: string, forced?: boolean) => void;

async function undoSettings(change: SettingsChange, force: boolean, changes: RunChange[], report: Report): Promise<void> {
  const group = settingsGroups.find((g) => g.key === change.group);
  const label = group?.label ?? change.group;
  const key = `settings.${change.group}`;
  try {
    const [row] = await adminDb().select({ value: admin.settings.value }).from(admin.settings).where(eq(admin.settings.key, change.group)).limit(1);
    const current = row ? JSON.parse(row.value) as Record<string, unknown> : null;
    const untouched = current !== null && canonical(current) === canonical(change.after);
    if (!untouched && !force) {
      report(key, 'settings', label, 'conflict', 'ההגדרות שונו מאז הריצה; לא שוחזרו');
      return;
    }
    const defaults = (siteSettingsDefaults as unknown as Record<string, Record<string, unknown>>)[change.group] ?? {};
    // What the owner had saved goes back as theirs, protected; what the code had, as the code's.
    const after = await saveSettingsGroup(change.group, change.before ?? defaults, change.forced ? RESTORE_ACTOR : CONTENT_ACTOR);
    changes.push({ kind: 'settings', action: 'restored', group: change.group, forced: !untouched, before: current, after });
    report(key, 'settings', label, 'restored', change.before ? 'הוחזרו הערכים שלפני הריצה' : 'הוחזרו ערכי ברירת המחדל', !untouched);
  } catch (error) {
    report(key, 'settings', label, 'failed', message(error));
  }
}

async function undoEntry(change: EntryChange, force: boolean, changes: RunChange[], report: Report): Promise<void> {
  const [row] = await adminDb().select().from(admin.entries).where(eq(admin.entries.id, change.id)).limit(1);
  const label = change.title;
  const record = (action: EntryChange['action'], versionAfter: number | null, published: boolean, forced: boolean) => {
    changes.push({
      kind: 'entry', action, id: change.id, type: change.type, key: change.key, title: change.title, forced,
      versionBefore: row?.version ?? null, versionAfter, liveBefore: row?.status === 'published' && !row.hasUnpublishedChanges,
      statusBefore: row?.status ?? null, published,
    });
  };
  try {
    if (!row) {
      report(change.key, 'entry', label, 'failed', 'הפריט לא נמצא במסד');
      return;
    }
    const definition = getContentType(change.type);
    const changedSince = row.version !== change.versionAfter;
    if (change.action === 'removed') {
      if (!row.deletedAt) {
        report(change.key, 'entry', label, 'unchanged', 'כבר קיים');
        return;
      }
      await restoreDeletedEntry(change.id, CONTENT_ACTOR);
      let published = false;
      if (change.liveBefore) {
        await publishEntry(change.id, CONTENT_ACTOR);
        published = true;
      }
      record('restored', row.version, published, false);
      report(change.key, 'entry', label, 'restored', published ? 'שוחזר ופורסם כמו לפני הריצה' : 'שוחזר כטיוטה, כמו לפני הריצה');
      return;
    }
    if (row.deletedAt) {
      report(change.key, 'entry', label, 'unchanged', 'נמחק מאז הריצה');
      return;
    }
    if (changedSince && !force) {
      report(change.key, 'entry', label, 'conflict', 'נערך מאז הריצה; לא שוחזר');
      return;
    }
    if ((change.action === 'created' || change.action === 'recreated') && definition?.kind !== 'singleton') {
      await deleteEntry(change.id, CONTENT_ACTOR, { expectedVersion: row.version });
      record('removed', row.version, false, changedSince);
      report(change.key, 'entry', label, 'removed', change.action === 'created' ? 'נוצר בריצה; הוסר' : 'נוצר מחדש בריצה; הוסר שוב', changedSince);
      return;
    }
    if (change.action === 'created') {
      // A single page cannot be deleted: what the run put on the site comes off it.
      if (row.status === 'published') await unpublishEntry(change.id, CONTENT_ACTOR);
      record('unpublished', row.version, false, changedSince);
      report(change.key, 'entry', label, 'unpublished', 'עמוד יחידני אינו נמחק; הוסר מהאתר', changedSince);
      return;
    }
    if (change.action === 'updated') {
      const restored = await restoreVersion(change.id, change.versionBefore!, CONTENT_ACTOR, row.version);
      let published = false;
      if (change.liveBefore) {
        await publishEntry(change.id, CONTENT_ACTOR);
        published = true;
      } else if (change.published && change.statusBefore !== 'published') {
        await unpublishEntry(change.id, CONTENT_ACTOR);
      }
      record('restored', restored.version, published, changedSince);
      report(change.key, 'entry', label, 'restored',
        change.published && change.statusBefore === 'published' && !change.liveBefore
          ? 'התוכן שוחזר; הגרסה שהייתה באתר לפני הריצה אינה שמורה בנפרד, ולכן השינוי ממתין לפרסום'
          : `הוחזרה גרסה ${change.versionBefore}`,
        changedSince);
      return;
    }
    if (change.action === 'published') {
      if (change.statusBefore !== 'published' && row.status === 'published') {
        await unpublishEntry(change.id, CONTENT_ACTOR);
        record('unpublished', row.version, false, changedSince);
        report(change.key, 'entry', label, 'unpublished', 'הוסר מהאתר, כמו לפני הריצה', changedSince);
      } else {
        report(change.key, 'entry', label, 'unchanged', 'הגרסה שהייתה באתר לפני הריצה אינה שמורה בנפרד; לא שונה');
      }
      return;
    }
    report(change.key, 'entry', label, 'unchanged', 'אין מה לשחזר');
  } catch (error) {
    report(change.key, 'entry', label, isConflict(error) ? 'conflict' : 'failed', message(error));
  }
}

export type { RunRecord };
