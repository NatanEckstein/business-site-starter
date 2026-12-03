import 'server-only';
import { desc, eq, lt, and, sql } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import { maintenanceRuns, type MaintenanceRunRow } from '@core/db/schema/admin';
import { env } from '@core/env';
import { newId } from '@core/security/crypto';
import { errorSummary } from '@core/util/errors';
import { cutoff, RETENTION } from '@core/util/retention';
import { writeAudit } from '@core/util/audit';
import { drainNotifications, purgeNotifications } from '@core/integrations/notifications';
import { purgeSubmissions } from '@core/forms/service';
import { purgeExpiredSessions } from '@core/auth/session';
import { purgeExpiredAuthStates } from '@core/auth/google';
import { getSiteSettingsStrict } from '@core/content/settings';
import { purgeAuditLog } from '@core/util/audit';
import { purgeSecurityEvents } from '@core/security/events';
import { purgeRateLimits } from '@core/security/rate-limit';
import { cadence, hebrewAgo, hebrewDuration } from './describe';

export { hebrewAgo, hebrewDuration };

/**
 * SCHEDULED MAINTENANCE.
 *
 * Retrying e-mail notifications and applying every retention window is one
 * job with one entry point, whatever starts it: a scheduler calling
 * `/api/cron` (Vercel Cron in the documented deployment, or any cron service
 * that can send the secret), or the owner pressing "run now".
 *
 *   • Every run is recorded in `maintenance_runs` — when, what started it,
 *     how long it took and what each step did — so the System screen and the
 *     attention list can say "maintenance has never run" or "the last run
 *     failed" instead of the site silently keeping data it promised to delete.
 *   • A run in progress is the lock. A second trigger while one runs is
 *     answered "skipped", so two schedulers configured by mistake cost
 *     nothing; a run that died is taken over once its lease expires.
 *   • Each step runs on its own: a failing purge does not stop the e-mail
 *     retries, and the record says which step failed and why — the error's
 *     kind, never its values (`errorSummary`).
 *   • The sending steps stop starting new attempts after a time budget, so a
 *     run fits inside a hosting platform's request limit; what is left is
 *     sent by the next run.
 */

export const MAINTENANCE_SOURCES = ['external', 'vercel-cron', 'manual'] as const;
export type MaintenanceSource = (typeof MAINTENANCE_SOURCES)[number];

export const MAINTENANCE_SOURCE_LABELS: Record<MaintenanceSource, string> = {
  external: 'שירות תזמון חיצוני',
  'vercel-cron': 'Vercel Cron',
  manual: 'הפעלה ידנית מהניהול',
};

/** How long a run holds the lock. Far beyond the time budget; a run older than this died. */
export const MAINTENANCE_LEASE_MS = 10 * 60_000;
/** After this, the sending steps start no new attempt. */
const SEND_BUDGET_MS = 40_000;

interface StepContext {
  deadline: number;
  retention: () => Promise<{ submissions: number }>;
}

interface Step {
  key: string;
  label: string;
  run: (context: StepContext) => Promise<unknown>;
}

const STEPS: readonly Step[] = [
  { key: 'notifications', label: 'שליחה חוזרת של התראות מייל', run: ({ deadline }) => drainNotifications(50, { deadline }) },
  { key: 'sessions', label: 'מחיקת הפעלות ניהול שפג תוקפן', run: () => purgeExpiredSessions() },
  { key: 'authStates', label: 'מחיקת בקשות התחברות שפג תוקפן', run: async () => { await purgeExpiredAuthStates(); return null; } },
  { key: 'submissions', label: 'מחיקת פניות שנמחקו וספאם לפי מדיניות השמירה', run: async ({ retention }) => purgeSubmissions((await retention()).submissions) },
  { key: 'audit', label: 'מחיקת רשומות ישנות מיומן הפעולות', run: () => purgeAuditLog() },
  { key: 'security', label: 'מחיקת אירועי אבטחה ישנים', run: () => purgeSecurityEvents() },
  { key: 'rateLimits', label: 'מחיקת מוני הגבלת קצב ישנים', run: () => purgeRateLimits() },
  { key: 'notificationReceipts', label: 'מחיקת קבלות ישנות של התראות מייל', run: () => purgeNotifications() },
  { key: 'maintenanceRuns', label: 'מחיקת תיעוד ריצות תחזוקה ישן', run: () => purgeMaintenanceRuns() },
];

export const MAINTENANCE_STEP_LABELS: Record<string, string> = Object.fromEntries(STEPS.map((step) => [step.key, step.label]));

export interface StepResult {
  key: string;
  ok: boolean;
  ms: number;
  /** What the step reports: a count, or counts of what was sent. */
  result?: unknown;
  /** The kind of failure, never its values. */
  error?: string;
}

export type RunStatus = 'running' | 'ok' | 'failed' | 'interrupted';

export interface MaintenanceRunSummary {
  id: string;
  source: string;
  sourceLabel: string;
  status: RunStatus;
  requestedBy: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  steps: StepResult[];
  /** Labels of the steps that failed. */
  failedSteps: string[];
  error: string;
}

const INTERRUPTED = 'הריצה נקטעה לפני שהסתיימה – למשל, השרת הופעל מחדש או חרג ממגבלת הזמן של שירות האירוח.';

function summarizeRun(row: MaintenanceRunRow, now = Date.now()): MaintenanceRunSummary {
  let steps: StepResult[] = [];
  try {
    const parsed = JSON.parse(row.steps) as unknown;
    if (Array.isArray(parsed)) steps = parsed as StepResult[];
  } catch { /* an unreadable record still says when it ran */ }
  const stale = row.status === 'running' && now - row.startedAt.getTime() > MAINTENANCE_LEASE_MS;
  const source = row.source as MaintenanceSource;
  return {
    id: row.id,
    source: row.source,
    sourceLabel: MAINTENANCE_SOURCE_LABELS[source] ?? row.source,
    status: stale ? 'interrupted' : row.status,
    requestedBy: row.requestedBy,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    durationMs: row.durationMs,
    steps,
    failedSteps: steps.filter((step) => !step.ok).map((step) => MAINTENANCE_STEP_LABELS[step.key] ?? step.key),
    error: stale ? INTERRUPTED : row.error,
  };
}

/** What `/api/cron` has always answered, so a scheduler that reads it keeps working. */
export interface MaintenanceReport {
  notifications: unknown;
  sessions: unknown;
  submissionsPurged: unknown;
  logsPurged: { audit: unknown; security: unknown; rateLimits: unknown; notifications: unknown };
}

export type MaintenanceOutcome =
  | { status: 'ok' | 'failed'; run: MaintenanceRunSummary; report: MaintenanceReport; recorded: boolean }
  | { status: 'skipped'; reason: 'already_running'; runningSince: string };

/**
 * Take the lock: insert this run, unless another started inside the lease.
 * One statement, so two triggers at the same moment cannot both win it.
 */
async function acquire(id: string, source: MaintenanceSource, requestedBy: string, startedAt: number): Promise<boolean> {
  await adminDb().update(maintenanceRuns)
    .set({ status: 'failed', error: INTERRUPTED })
    .where(and(eq(maintenanceRuns.status, 'running'), lt(maintenanceRuns.startedAt, new Date(startedAt - MAINTENANCE_LEASE_MS))));
  const inserted = await adminDb().run(sql`
    INSERT INTO maintenance_runs (id, source, status, requested_by, started_at, duration_ms, steps, error)
    SELECT ${id}, ${source}, 'running', ${requestedBy}, ${startedAt}, 0, '[]', ''
    WHERE NOT EXISTS (
      SELECT 1 FROM maintenance_runs WHERE status = 'running' AND started_at >= ${startedAt - MAINTENANCE_LEASE_MS}
    )`);
  return Number(inserted.rowsAffected ?? 0) === 1;
}

export async function runMaintenance(options: { source: MaintenanceSource; requestedBy?: string }): Promise<MaintenanceOutcome> {
  const startedAt = Date.now();
  const id = newId('mnt');
  const requestedBy = (options.requestedBy ?? '').slice(0, 200);

  // Without the record (an upgrade still pending, a database hiccup) the
  // maintenance itself still runs: every step is safe to repeat, and
  // deliveries are claimed one by one, so the lock is a courtesy, not what
  // keeps anything correct.
  let recorded = true;
  try {
    await ensureAdminSchema();
    if (!(await acquire(id, options.source, requestedBy, startedAt))) {
      const running = await adminDb().select().from(maintenanceRuns)
        .where(eq(maintenanceRuns.status, 'running')).orderBy(desc(maintenanceRuns.startedAt)).limit(1);
      return { status: 'skipped', reason: 'already_running', runningSince: (running[0]?.startedAt ?? new Date(startedAt)).toISOString() };
    }
  } catch (error) {
    recorded = false;
    console.error('[maintenance] running without a record:', errorSummary(error));
  }

  let retention: Promise<{ submissions: number }> | null = null;
  const context: StepContext = {
    deadline: startedAt + SEND_BUDGET_MS,
    // Read once, strictly: if the owner's windows cannot be read, nothing is
    // deleted by a default the owner may have lengthened.
    retention: () => (retention ??= getSiteSettingsStrict().then((settings) => ({
      submissions: settings.privacy?.submissionRetentionDays ?? 730,
    }))),
  };

  const steps: StepResult[] = [];
  for (const step of STEPS) {
    const began = Date.now();
    try {
      const result = await step.run(context);
      steps.push({ key: step.key, ok: true, ms: Date.now() - began, ...(result === null || result === undefined ? {} : { result }) });
    } catch (error) {
      steps.push({ key: step.key, ok: false, ms: Date.now() - began, error: errorSummary(error).slice(0, 200) });
    }
  }

  const finishedAt = Date.now();
  const failed = steps.filter((step) => !step.ok);
  const status = failed.length ? 'failed' : 'ok';
  const error = failed.length
    ? `נכשלו ${failed.length} מתוך ${steps.length} שלבים: ${failed.map((step) => MAINTENANCE_STEP_LABELS[step.key]).join(', ')}.`
    : '';
  const row: MaintenanceRunRow = {
    id, source: options.source, status, requestedBy,
    startedAt: new Date(startedAt), finishedAt: new Date(finishedAt), durationMs: finishedAt - startedAt,
    steps: JSON.stringify(steps), error,
  };
  if (recorded) {
    try {
      await adminDb().update(maintenanceRuns)
        .set({ status, finishedAt: row.finishedAt, durationMs: row.durationMs, steps: row.steps, error })
        .where(eq(maintenanceRuns.id, id));
    } catch (failure) {
      recorded = false;
      console.error('[maintenance] could not record the run:', errorSummary(failure));
    }
  }

  const result = (key: string) => {
    const step = steps.find((item) => item.key === key);
    return step?.ok ? (step.result ?? 0) : null;
  };
  const report: MaintenanceReport = {
    notifications: result('notifications'),
    sessions: result('sessions'),
    submissionsPurged: result('submissions'),
    logsPurged: {
      audit: result('audit'),
      security: result('security'),
      rateLimits: result('rateLimits'),
      notifications: result('notificationReceipts'),
    },
  };
  await writeAudit({
    actorType: options.source === 'manual' ? 'admin' : 'system',
    actorId: options.source === 'manual' && requestedBy ? requestedBy : 'cron',
    action: 'cron.run',
    entityType: 'maintenance_run',
    entityId: id,
    success: status === 'ok',
    changes: { source: options.source, status, failed: failed.map((step) => step.key), ...report },
  });

  return { status, run: summarizeRun(row, finishedAt), report, recorded };
}

/** Run records past their window. The newest is always kept, whatever its age. */
export async function purgeMaintenanceRuns(days: number = RETENTION.maintenanceRunDays): Promise<number> {
  await ensureAdminSchema();
  const newest = await adminDb().select({ id: maintenanceRuns.id }).from(maintenanceRuns).orderBy(desc(maintenanceRuns.startedAt)).limit(1);
  const result = await adminDb().delete(maintenanceRuns).where(and(
    lt(maintenanceRuns.startedAt, cutoff(days)),
    newest[0] ? sql`${maintenanceRuns.id} != ${newest[0].id}` : undefined,
  ));
  return Number(result.rowsAffected ?? 0);
}

// ── Status ─────────────────────────────────────────────────────────────────

export interface SchedulerConfig {
  /** How often a run is expected, in minutes. */
  intervalMinutes: number;
  /** CRON_SECRET is set, so an outside scheduler can be authorised. Never the value. */
  externalReady: boolean;
}

export function schedulerConfig(): SchedulerConfig {
  return {
    intervalMinutes: env.MAINTENANCE_INTERVAL_MINUTES,
    externalReady: Boolean(env.CRON_SECRET),
  };
}

export interface MaintenanceAssessment {
  status: 'ok' | 'warn' | 'down';
  /** One sentence: what is true now. */
  detail: string;
  /** What to do about it, when anything. */
  action?: string;
}

export interface MaintenanceStatus {
  recent: MaintenanceRunSummary[];
  lastRun: MaintenanceRunSummary | null;
  lastSuccess: MaintenanceRunSummary | null;
  config: SchedulerConfig;
  assessment: MaintenanceAssessment;
}

export async function maintenanceStatus(limit = 10): Promise<MaintenanceStatus> {
  await ensureAdminSchema();
  const now = Date.now();
  const rows = await adminDb().select().from(maintenanceRuns).orderBy(desc(maintenanceRuns.startedAt)).limit(Math.min(Math.max(limit, 1), 50));
  const success = await adminDb().select().from(maintenanceRuns)
    .where(eq(maintenanceRuns.status, 'ok')).orderBy(desc(maintenanceRuns.startedAt)).limit(1);
  const recent = rows.map((row) => summarizeRun(row, now));
  const lastSuccess = success[0] ? summarizeRun(success[0], now) : null;
  const config = schedulerConfig();
  // The run that matters for "is it working" is the latest one that ended,
  // or that should have ended; one still inside its lease has not failed yet.
  const latest = recent.find((run) => run.status !== 'running') ?? null;
  return {
    recent,
    lastRun: recent[0] ?? null,
    lastSuccess,
    config,
    assessment: assessMaintenance({
      now,
      latest: latest ? { status: latest.status, startedAt: Date.parse(latest.startedAt), failedSteps: latest.failedSteps } : null,
      lastSuccessAt: lastSuccess ? Date.parse(lastSuccess.startedAt) : null,
      everRan: recent.length > 0,
      production: env.isProd,
      config,
    }),
  };
}

export interface AssessmentInput {
  now: number;
  /** The latest run that is no longer in progress. */
  latest: { status: RunStatus; startedAt: number; failedSteps: string[] } | null;
  lastSuccessAt: number | null;
  /** Any run at all, including one in progress. */
  everRan: boolean;
  production: boolean;
  config: SchedulerConfig;
}

const CONSEQUENCE = 'התראות מייל שנכשלו לא נשלחות שוב, ומידע לא נמחק לפי מדיניות השמירה.';

/**
 * Whether scheduled maintenance is working, in the owner's words. Pure, so
 * every case is tested without a clock.
 *
 * Outside production a site that never ran maintenance is normal — nobody
 * schedules jobs on a laptop — so only a run that failed is reported there.
 */
export function assessMaintenance(input: AssessmentInput): MaintenanceAssessment {
  const { now, latest, lastSuccessAt, config, production } = input;
  const intervalMs = config.intervalMinutes * 60_000;
  const overdueMs = 2 * intervalMs + 15 * 60_000;
  const downMs = Math.max(24 * 3_600_000, 4 * intervalMs);
  const connect = config.externalReady
    ? 'יש לוודא שהתזמון קורא ל-/api/cron ' + cadence(config.intervalMinutes) + '. בפריסה ל-Vercel הקובץ vercel.json מגדיר זאת; בשרת אחר יש לחבר שירות תזמון. ההוראות ב-docs/DEPLOY.md.'
    : 'יש להגדיר CRON_SECRET בסביבת השרת. בפריסה ל-Vercel התזמון מוגדר כבר ב-vercel.json; בשרת אחר יש לחבר שירות תזמון שיקרא ל-/api/cron. ההוראות ב-docs/DEPLOY.md.';

  if (!input.everRan) {
    if (!production) return { status: 'ok', detail: 'התחזוקה המתוזמנת עוד לא רצה בסביבה הזו. מחוץ לפרודקשן אין בכך תקלה.' };
    return { status: 'down', detail: `התחזוקה המתוזמנת לא רצה אף פעם באתר הזה: ${CONSEQUENCE}`, action: connect };
  }
  if (!latest) return { status: 'ok', detail: 'ריצת תחזוקה מתבצעת עכשיו.' };

  const sinceSuccess = lastSuccessAt === null ? Number.POSITIVE_INFINITY : now - lastSuccessAt;
  const lastFailed = latest.status === 'failed' || latest.status === 'interrupted';
  if (lastFailed) {
    const what = latest.status === 'interrupted'
      ? 'נקטעה לפני שהסתיימה'
      : `נכשלה${latest.failedSteps.length ? ` בשלבים: ${latest.failedSteps.join(', ')}` : ''}`;
    const success = lastSuccessAt === null ? ' עוד לא הייתה ריצה מוצלחת.' : ` הריצה המוצלחת האחרונה: ${hebrewAgo(sinceSuccess)}.`;
    return {
      status: production && sinceSuccess > downMs ? 'down' : 'warn',
      detail: `ריצת התחזוקה האחרונה (${hebrewAgo(now - latest.startedAt)}) ${what}.${success}`,
      action: 'הפירוט של כל שלב נמצא בכרטיס "תחזוקה מתוזמנת" במסך מצב המערכת. אפשר להריץ שוב משם; אם הכישלון חוזר, יש לפנות למי שמתחזק את האתר.',
    };
  }
  if (production && sinceSuccess > overdueMs) {
    return {
      status: sinceSuccess > downMs ? 'down' : 'warn',
      detail: `התחזוקה המתוזמנת לא רצה בהצלחה כבר ${hebrewDuration(sinceSuccess)}, אף שהיא צפויה לרוץ ${cadence(config.intervalMinutes)}. ${CONSEQUENCE}`,
      action: `ייתכן שהתזמון הופסק או שהסוד השתנה. ${connect}`,
    };
  }
  return { status: 'ok', detail: `ריצת התחזוקה האחרונה הצליחה ${hebrewAgo(sinceSuccess)}.` };
}
