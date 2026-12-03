import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { callRoute } from './helpers/route-harness';
import { desc, eq } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { auditLog, maintenanceRuns, notifications, sessions, submissions } from '@core/db/schema/admin';
import { newId, sha256 } from '@core/security/crypto';
import { issueCsrfToken } from '@core/security/csrf';
import { sessionCookieName } from '@core/auth/policy';
import { env, resetEnvCache } from '@core/env';
import { envStatus, runSystemReport } from '@core/util/health';
import {
  MAINTENANCE_LEASE_MS, MAINTENANCE_STEP_LABELS, assessMaintenance, hebrewAgo, maintenanceStatus, purgeMaintenanceRuns,
  runMaintenance, type AssessmentInput,
} from '@core/jobs/maintenance';
import * as cronRoute from '../src/app/api/cron/route';
import * as maintenanceRoute from '../src/app/api/admin/v1/system/maintenance/route';

/**
 * SCHEDULED MAINTENANCE THAT ACTUALLY HAPPENS (#42).
 *
 * The job existed; nothing proved it ran. These tests pin what makes it
 * dependable: one entry point for every scheduler, a record of every run, a
 * lock that makes a second scheduler harmless, steps that fail on their own,
 * no deletion by a default the owner did not choose, and an honest answer in
 * "needs attention" when it never ran, stopped, or failed.
 */

const settingsFailure = vi.hoisted(() => ({ fail: false }));
vi.mock('@core/content/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@core/content/settings')>();
  return {
    ...actual,
    getSiteSettingsStrict: async () => {
      if (settingsFailure.fail) {
        // What a driver error looks like: the statement and its values in the message.
        throw Object.assign(new Error('Failed query: select * from settings\nparams: owner@example.com'), { name: 'LibsqlError', code: 'SQLITE_BUSY' });
      }
      return actual.getSiteSettingsStrict();
    },
  };
});

const BASE = 'https://test.example.com';
const SECRET = 'm'.repeat(40);
const DAY = 86_400_000;

type EnvPatch = Record<string, string | undefined>;
async function withEnv<T>(patch: EnvPatch, run: () => T | Promise<T>): Promise<T> {
  const vars = process.env as Record<string, string | undefined>;
  const previous: EnvPatch = {};
  for (const key of Object.keys(patch)) previous[key] = vars[key];
  const apply = (values: EnvPatch) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete vars[key];
      else vars[key] = value;
    }
    resetEnvCache();
  };
  try {
    apply(patch);
    return await run();
  } finally {
    apply(previous);
  }
}

beforeAll(async () => {
  await ensureSchemas();
});

afterEach(() => {
  settingsFailure.fail = false;
  vi.unstubAllGlobals();
});

async function clearRuns(): Promise<void> {
  await adminDb().delete(maintenanceRuns);
}

async function runs() {
  return adminDb().select().from(maintenanceRuns).orderBy(desc(maintenanceRuns.startedAt));
}

async function asAdmin(): Promise<{ cookies: Record<string, string>; headers: Record<string, string> }> {
  const secret = `session-secret-${Math.random().toString(36).slice(2)}`;
  const id = sha256(secret);
  const now = new Date();
  await adminDb().insert(sessions).values({
    id, adminEmail: 'owner@example.com', authMethod: 'google', createdAt: now, lastSeenAt: now,
    expiresAt: new Date(now.getTime() + 3_600_000), reauthAt: now, ipHash: null, userAgent: 'test', revokedAt: null,
  });
  return { cookies: { [sessionCookieName()]: secret }, headers: { 'x-csrf-token': issueCsrfToken(id) } };
}


describe('a maintenance run', () => {
  it('runs every step, records the run with each step\'s result, and audits it', async () => {
    await clearRuns();
    const outcome = await runMaintenance({ source: 'external' });
    expect(outcome.status).toBe('ok');
    if (outcome.status === 'skipped') return;
    expect(outcome.recorded).toBe(true);
    expect(outcome.run.steps.map((step) => step.key)).toEqual(Object.keys(MAINTENANCE_STEP_LABELS));
    expect(outcome.run.steps.every((step) => step.ok)).toBe(true);

    const [row] = await runs();
    expect(row).toMatchObject({ id: outcome.run.id, source: 'external', status: 'ok', error: '' });
    expect(row?.finishedAt).toBeInstanceOf(Date);
    expect(JSON.parse(row!.steps)).toHaveLength(Object.keys(MAINTENANCE_STEP_LABELS).length);

    const audit = await adminDb().select().from(auditLog).where(eq(auditLog.entityId, outcome.run.id));
    expect(audit[0]).toMatchObject({ action: 'cron.run', actorType: 'system', success: true });
  });

  it('lets only one of two simultaneous runs work; the other is skipped and recorded nowhere', async () => {
    await clearRuns();
    const [a, b] = await Promise.all([runMaintenance({ source: 'vercel-cron' }), runMaintenance({ source: 'external' })]);
    expect([a.status, b.status].sort()).toEqual(['ok', 'skipped']);
    const skipped = a.status === 'skipped' ? a : b;
    if (skipped.status === 'skipped') expect(skipped.reason).toBe('already_running');
    expect(await runs()).toHaveLength(1);
  });

  it('takes over from a run that died, and records the dead one as interrupted', async () => {
    await clearRuns();
    const dead = newId('mnt');
    await adminDb().insert(maintenanceRuns).values({
      id: dead, source: 'vercel-cron', status: 'running', startedAt: new Date(Date.now() - MAINTENANCE_LEASE_MS - 60_000),
    });
    const outcome = await runMaintenance({ source: 'external' });
    expect(outcome.status).toBe('ok');
    const old = (await runs()).find((row) => row.id === dead);
    expect(old?.status).toBe('failed');
    expect(old?.error).toContain('נקטעה');
  });

  it('keeps going when one step fails, says which, and never stores the error\'s values', async () => {
    await clearRuns();
    settingsFailure.fail = true;
    const outcome = await runMaintenance({ source: 'external' });
    expect(outcome.status).toBe('failed');
    if (outcome.status === 'skipped') return;
    const failed = outcome.run.steps.filter((step) => !step.ok).map((step) => step.key);
    expect(failed).toEqual(['submissions']);
    expect(outcome.run.steps.filter((step) => step.ok)).toHaveLength(Object.keys(MAINTENANCE_STEP_LABELS).length - 1);
    expect(outcome.run.failedSteps).toEqual([MAINTENANCE_STEP_LABELS.submissions]);
    const [row] = await runs();
    expect(row?.status).toBe('failed');
    expect(row?.steps).toContain('LibsqlError(SQLITE_BUSY)');
    expect(row?.steps).not.toContain('owner@example.com');
    expect(outcome.report.submissionsPurged).toBeNull();
    expect(outcome.report.logsPurged.audit).not.toBeNull();
  });

  it('deletes nothing by a default window when the owner\'s windows cannot be read', async () => {
    const id = newId('sub');
    const old = new Date(Date.now() - 800 * DAY);
    await adminDb().insert(submissions).values({ id, formKey: 'contact', displayName: 'ספאם ישן', status: 'spam', createdAt: old, updatedAt: old });
    settingsFailure.fail = true;
    await runMaintenance({ source: 'external' });
    expect(await adminDb().select().from(submissions).where(eq(submissions.id, id))).toHaveLength(1);

    settingsFailure.fail = false;
    await runMaintenance({ source: 'external' });
    expect(await adminDb().select().from(submissions).where(eq(submissions.id, id))).toHaveLength(0);
  });

  it('retries an e-mail that failed, inside the run', async () => {
    await clearRuns();
    await withEnv({ EMAIL_API_URL: 'https://mail.example.test/emails', EMAIL_API_KEY: 'test-only-key', EMAIL_FROM: 'site@example.test' }, async () => {
      const { saveSettingsGroup } = await import('@core/content/settings');
      const { SYSTEM_ACTOR } = await import('@core/content/entries');
      await saveSettingsGroup('contact', { notificationEmail: 'owner@example.test' }, SYSTEM_ACTOR);
      const submission = newId('sub');
      const now = new Date();
      await adminDb().insert(submissions).values({
        id: submission, formKey: 'contact', data: JSON.stringify({ name: 'דנה', phone: '050-1234567', message: 'שוב' }),
        status: 'new', displayName: 'דנה', createdAt: now, updatedAt: now,
      });
      const notification = newId('ntf');
      await adminDb().insert(notifications).values({
        id: notification, subjectType: 'submission', subjectId: submission, channel: 'email', status: 'pending',
        attempts: 1, lastError: 'HTTP 503', nextAttemptAt: new Date(Date.now() - 1000), createdAt: now, sentAt: null,
      });
      const sent: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        sent.push(url);
        return new Response('{"id":"1"}', { status: 200 });
      }));
      const outcome = await runMaintenance({ source: 'vercel-cron' });
      if (outcome.status === 'skipped') throw new Error('skipped');
      expect(outcome.report.notifications).toMatchObject({ sent: 1, failed: 0, deferred: 0 });
      expect(sent).toEqual(['https://mail.example.test/emails']);
      expect((await adminDb().select().from(notifications).where(eq(notifications.id, notification)))[0]?.status).toBe('sent');
    });
  });

  it('keeps run records for their window, and always the newest', async () => {
    await clearRuns();
    const old = new Date(Date.now() - 200 * DAY);
    await adminDb().insert(maintenanceRuns).values([
      { id: 'mnt_older', source: 'external', status: 'ok', startedAt: new Date(old.getTime() - DAY), finishedAt: old },
      { id: 'mnt_newest', source: 'external', status: 'ok', startedAt: old, finishedAt: old },
    ]);
    expect(await purgeMaintenanceRuns()).toBe(1);
    expect((await runs()).map((row) => row.id)).toEqual(['mnt_newest']);
  });
});

describe('whether maintenance is working', () => {
  const NOW = Date.UTC(2026, 9, 18, 12, 0, 0);
  const external = { intervalMinutes: 60, externalReady: true };
  const input = (patch: Partial<AssessmentInput>): AssessmentInput => ({
    now: NOW, latest: null, lastSuccessAt: null, everRan: false, production: true, config: external, ...patch,
  });
  const ok = (minutesAgo: number) => ({ latest: { status: 'ok' as const, startedAt: NOW - minutesAgo * 60_000, failedSteps: [] }, lastSuccessAt: NOW - minutesAgo * 60_000, everRan: true });

  it('is an outage in production when it never ran, and says how to connect it', () => {
    const never = assessMaintenance(input({}));
    expect(never.status).toBe('down');
    expect(never.detail).toContain('לא רצה אף פעם');
    expect(never.action).toContain('/api/cron');
    expect(assessMaintenance(input({ config: { ...external, externalReady: false } })).action).toContain('CRON_SECRET');
    // The deployment the template documents already schedules it.
    expect(never.action).toContain('vercel.json');
  });

  it('is nothing to fix on a development machine that never scheduled it', () => {
    expect(assessMaintenance(input({ production: false })).status).toBe('ok');
    expect(assessMaintenance(input({ production: false, ...ok(10 * 24 * 60) })).status).toBe('ok');
  });

  it('is fine within the expected cadence, late after two intervals, and an outage after a day', () => {
    expect(assessMaintenance(input(ok(70))).status).toBe('ok');
    expect(assessMaintenance(input(ok(70))).detail).toContain('לפני שעה');
    const late = assessMaintenance(input(ok(3 * 60)));
    expect(late.status).toBe('warn');
    expect(late.detail).toContain('כבר 3 שעות');
    expect(assessMaintenance(input(ok(25 * 60))).status).toBe('down');
  });

  it('follows a daily cadence when that is what was configured', () => {
    const daily = { ...external, intervalMinutes: 1440 };
    expect(assessMaintenance(input({ ...ok(23 * 60), config: daily })).status).toBe('ok');
    expect(assessMaintenance(input({ ...ok(49 * 60), config: daily })).status).toBe('warn');
    expect(assessMaintenance(input({ ...ok(5 * 24 * 60), config: daily })).status).toBe('down');
  });

  it('names the failed steps of the latest run, and how long since one worked', () => {
    const failed = assessMaintenance(input({
      everRan: true, lastSuccessAt: NOW - 2 * 3_600_000,
      latest: { status: 'failed', startedAt: NOW - 10 * 60_000, failedSteps: [MAINTENANCE_STEP_LABELS.notifications!] },
    }));
    expect(failed.status).toBe('warn');
    expect(failed.detail).toContain(MAINTENANCE_STEP_LABELS.notifications!);
    expect(failed.detail).toContain('לפני שעתיים');
    expect(assessMaintenance(input({ everRan: true, latest: { status: 'interrupted', startedAt: NOW - 60_000, failedSteps: [] } })).detail).toContain('נקטעה');
    expect(assessMaintenance(input({ everRan: true, lastSuccessAt: NOW - 3 * DAY, latest: { status: 'failed', startedAt: NOW, failedSteps: [] } })).status).toBe('down');
  });

  it('waits for a first run that is still in progress', () => {
    expect(assessMaintenance(input({ everRan: true })).status).toBe('ok');
  });

  it('speaks Hebrew about time', () => {
    expect(hebrewAgo(30_000)).toBe('לפני פחות מדקה');
    expect(hebrewAgo(60_000)).toBe('לפני דקה');
    expect(hebrewAgo(2 * 3_600_000)).toBe('לפני שעתיים');
    expect(hebrewAgo(2 * DAY)).toBe('לפני יומיים');
  });

  it('reaches the System screen and "needs attention" from the run record', async () => {
    await clearRuns();
    // An hourly schedule, so four hours without a run is late.
    await withEnv({ APP_ENV: 'production', CRON_SECRET: SECRET, MAINTENANCE_INTERVAL_MINUTES: '60' }, async () => {
      const never = (await runSystemReport()).checks.find((check) => check.key === 'maintenance');
      expect(never).toMatchObject({ status: 'down', href: '/admin/system#maintenance' });
      expect(never?.attention).toContain('לא רצה אף פעם');

      await runMaintenance({ source: 'external' });
      const fresh = (await runSystemReport()).checks.find((check) => check.key === 'maintenance');
      expect(fresh?.status).toBe('ok');

      await adminDb().update(maintenanceRuns).set({ startedAt: new Date(Date.now() - 4 * 3_600_000) });
      expect((await runSystemReport()).checks.find((check) => check.key === 'maintenance')?.status).toBe('warn');
    });
    // The default daily schedule: four hours is on time, three days late, five an outage.
    await withEnv({ APP_ENV: 'production', CRON_SECRET: SECRET, MAINTENANCE_INTERVAL_MINUTES: undefined }, async () => {
      const status = async () => (await runSystemReport()).checks.find((check) => check.key === 'maintenance')?.status;
      expect(await status()).toBe('ok');
      await adminDb().update(maintenanceRuns).set({ startedAt: new Date(Date.now() - 3 * DAY) });
      expect(await status()).toBe('warn');
      await adminDb().update(maintenanceRuns).set({ startedAt: new Date(Date.now() - 5 * DAY) });
      expect(await status()).toBe('down');
    });
    expect((await maintenanceStatus()).recent.length).toBeGreaterThan(0);
  });
});

describe('/api/cron', () => {
  const cron = (options: { method?: string; query?: string; headers?: Record<string, string> } = {}) =>
    callRoute((options.method === 'POST' ? cronRoute.POST : cronRoute.GET) as never, `${BASE}/api/cron${options.query ?? ''}`, {}, {
      method: options.method ?? 'GET', headers: { authorization: `Bearer ${SECRET}`, ...options.headers },
    });

  it('refuses without the secret, and when the server has none', async () => {
    await withEnv({ CRON_SECRET: SECRET }, async () => {
      expect((await cron({ headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
      expect((await cron({ headers: { authorization: '' } })).status).toBe(401);
    });
    await withEnv({ CRON_SECRET: undefined }, async () => {
      expect((await cron()).status).toBe(401);
    });
  });

  it('answers a check with the site and environment, and runs nothing', async () => {
    await clearRuns();
    await withEnv({ CRON_SECRET: SECRET }, async () => {
      const check = await cron({ query: '?check=1' });
      expect(check.status).toBe(200);
      expect(check.body).toMatchObject({ ok: true, site: 'https://test.example.com', environment: 'development', lastRun: null });
      expect(check.headers['cache-control']).toBe('no-store');
      expect(await runs()).toHaveLength(0);
      expect(JSON.stringify(check.body)).not.toContain(SECRET);
    });
  });

  it('runs on GET and on POST, reports each step, and keeps the fields it always answered', async () => {
    await clearRuns();
    await withEnv({ CRON_SECRET: SECRET }, async () => {
      const get = await cron({ headers: { 'x-maintenance-source': 'vercel-cron' } });
      expect(get.status).toBe(200);
      expect(get.body.status).toBe('ok');
      expect(Object.keys(get.body.logsPurged as object).sort()).toEqual(['audit', 'notifications', 'rateLimits', 'security']);
      expect((get.body.run as Record<string, unknown>).source).toBe('vercel-cron');

      const post = await cron({ method: 'POST', headers: { 'user-agent': 'vercel-cron/1.0' } });
      expect(post.status).toBe(200);
      expect((post.body.run as Record<string, unknown>).source).toBe('vercel-cron');

      // A source outside the list is recorded as plain "external", never as free text.
      const odd = await cron({ headers: { 'x-maintenance-source': 'manual' } });
      expect((odd.body.run as Record<string, unknown>).source).toBe('external');
      const retired = await cron({ headers: { 'x-maintenance-source': 'github-actions' } });
      expect((retired.body.run as Record<string, unknown>).source).toBe('external');
    });
    expect((await runs()).map((row) => row.source).sort()).toEqual(['external', 'external', 'vercel-cron', 'vercel-cron']);
  });

  it('answers 500 with the report when a step failed, so the scheduler marks the run failed', async () => {
    await clearRuns();
    settingsFailure.fail = true;
    await withEnv({ CRON_SECRET: SECRET }, async () => {
      const failed = await cron();
      expect(failed.status).toBe(500);
      expect(failed.body.status).toBe('failed');
      expect((failed.body.run as Record<string, unknown>).failedSteps).toHaveLength(1);
    });
  });

  it('answers "skipped" while another run holds the lock', async () => {
    await clearRuns();
    await adminDb().insert(maintenanceRuns).values({ id: newId('mnt'), source: 'vercel-cron', status: 'running', startedAt: new Date() });
    await withEnv({ CRON_SECRET: SECRET }, async () => {
      const skipped = await cron();
      expect(skipped.status).toBe(200);
      expect(skipped.body).toMatchObject({ status: 'skipped', reason: 'already_running' });
    });
  });
});

describe('maintenance from the admin', () => {
  const url = `${BASE}/api/admin/v1/system/maintenance`;

  it('shows the status and recent runs to a signed-in admin, and to no one else', async () => {
    await clearRuns();
    await runMaintenance({ source: 'external' });
    const admin = await asAdmin();
    const result = await callRoute(maintenanceRoute.GET as never, url, {}, admin);
    expect(result.status).toBe(200);
    const maintenance = result.body.maintenance as Record<string, unknown>;
    expect((maintenance.recent as unknown[]).length).toBe(1);
    expect(maintenance.config).toEqual({ intervalMinutes: 1440, externalReady: false });
    expect((await callRoute(maintenanceRoute.GET as never, url, {})).status).toBe(401);
  });

  it('runs it now for a person in the admin, recorded as theirs, and never without a session and its CSRF token', async () => {
    await clearRuns();
    const admin = await asAdmin();
    const result = await callRoute(maintenanceRoute.POST as never, url, {}, { method: 'POST', body: {}, ...admin });
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('ok');
    expect((await runs())[0]).toMatchObject({ source: 'manual', requestedBy: 'owner@example.com' });

    expect((await callRoute(maintenanceRoute.POST as never, url, {}, { method: 'POST', body: {} })).status).toBe(401);
    expect((await callRoute(maintenanceRoute.POST as never, url, {}, { method: 'POST', body: {}, cookies: admin.cookies })).status).toBe(403);
    expect(await runs()).toHaveLength(1);
  });
});

describe('the environment', () => {
  it('asks for CRON_SECRET in production, since without it nothing is retried or deleted', async () => {
    await withEnv({ APP_ENV: 'production', CRON_SECRET: undefined }, () => {
      expect(env.problems.find((problem) => problem.name === 'CRON_SECRET')?.level).toBe('error');
      expect(envStatus().find((item) => item.name === 'CRON_SECRET')?.status).toBe('missing');
    });
    await withEnv({ APP_ENV: 'development', CRON_SECRET: undefined }, () => {
      expect(env.problems.some((problem) => problem.name === 'CRON_SECRET')).toBe(false);
    });
  });

  it('stops a production build without CRON_SECRET, and lets it through with one', () => {
    const run = (extra: Record<string, string>) => {
      try {
        return { code: 0, output: execFileSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', 'scripts/env-check.ts'], {
          // Capture stderr too: by default it would also be printed, and a
          // passing `npm run verify` would show the check's red ✗ line.
          cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            PATH: process.env.PATH ?? '', NODE_ENV: 'production', APP_ENV: 'production',
            SITE_URL: 'https://client.example.co.il', SESSION_SECRET: 'p'.repeat(40),
            CONTENT_DB_URL: 'libsql://public.example.test', CONTENT_DB_READ_TOKEN: 'r', CONTENT_DB_WRITE_TOKEN: 'w',
            ADMIN_DB_URL: 'libsql://admin.example.test', ADMIN_DB_AUTH_TOKEN: 'a', ADMIN_EMAILS: 'owner@example.com',
            GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', S3_ENDPOINT: 'https://s3.example.test', S3_ACCESS_KEY_ID: 'k',
            S3_SECRET_ACCESS_KEY: 's', S3_PUBLIC_BUCKET: 'b', S3_PUBLIC_BASE_URL: 'https://cdn.example.test', ...extra,
          },
        }) };
      } catch (error) {
        const failure = error as { status: number; stdout: string; stderr: string };
        return { code: failure.status, output: `${failure.stdout}${failure.stderr}` };
      }
    };
    const without = run({});
    expect(without.code).toBe(1);
    expect(without.output).toContain('CRON_SECRET');
    const withSecret = run({ CRON_SECRET: SECRET });
    expect(withSecret.output).not.toMatch(/✗ CRON_SECRET/);
    expect(withSecret.code).toBe(0);
  });

  it('expects a daily run by default, the schedule vercel.json sets', async () => {
    await withEnv({ MAINTENANCE_INTERVAL_MINUTES: undefined }, () => expect(env.MAINTENANCE_INTERVAL_MINUTES).toBe(1440));
  });

  it('keeps the interval within bounds', async () => {
    await withEnv({ MAINTENANCE_INTERVAL_MINUTES: '60' }, () => expect(env.MAINTENANCE_INTERVAL_MINUTES).toBe(60));
    // Out of bounds is reported and not used; the site keeps running on the default.
    await withEnv({ MAINTENANCE_INTERVAL_MINUTES: '1' }, () => {
      expect(env.MAINTENANCE_INTERVAL_MINUTES).toBe(1440);
      expect(env.problems.find((problem) => problem.name === 'MAINTENANCE_INTERVAL_MINUTES')?.level).toBe('error');
    });
  });
});
