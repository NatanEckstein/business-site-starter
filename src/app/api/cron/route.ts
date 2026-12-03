import { type NextRequest, NextResponse } from 'next/server';
import { env } from '@core/env';
import { safeEqual } from '@core/security/crypto';
import { maintenanceStatus, runMaintenance, type MaintenanceSource } from '@core/jobs/maintenance';

/**
 * Scheduled maintenance, called from outside: retry queued e-mail
 * notifications and apply every retention window (`@core/jobs/maintenance`).
 *
 * Protected by a shared secret compared in constant time. Without CRON_SECRET
 * the endpoint refuses to run rather than running unauthenticated — which is
 * why a production deployment without one is reported as a deployment error.
 *
 *   GET or POST            run now. 200 when every step succeeded, 500 with
 *                          the same report when one failed, 200 "skipped"
 *                          when another run is still in progress.
 *   ?check=1               run nothing: answer which site and environment
 *                          this is and how maintenance last went, so a
 *                          scheduler being set up can prove it reaches the
 *                          right site with the right secret.
 *
 * `x-maintenance-source` names the scheduler for the run record — one of a
 * fixed list, never free text. Vercel Cron is recognised by its user agent.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Honoured by hosts that bound a request's duration (Vercel); the run itself
// stops starting new deliveries well before this.
export const maxDuration = 60;

const NAMED_SOURCES: readonly MaintenanceSource[] = ['vercel-cron', 'external'];

function sourceOf(req: NextRequest): MaintenanceSource {
  const named = req.headers.get('x-maintenance-source')?.trim().toLowerCase();
  if (named && (NAMED_SOURCES as readonly string[]).includes(named)) return named as MaintenanceSource;
  if (/^vercel-cron\//i.test(req.headers.get('user-agent') ?? '')) return 'vercel-cron';
  return 'external';
}

const NO_STORE = { 'cache-control': 'no-store' };

async function handle(req: NextRequest) {
  const provided = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!env.CRON_SECRET || !safeEqual(provided, env.CRON_SECRET)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  }

  if (req.nextUrl.searchParams.get('check') === '1') {
    const status = await maintenanceStatus(1).catch(() => null);
    const last = status?.lastRun;
    return NextResponse.json({
      ok: true,
      site: new URL(env.SITE_URL).origin,
      environment: env.APP_ENV,
      scheduler: status ? { intervalMinutes: status.config.intervalMinutes } : null,
      lastRun: last ? { status: last.status, source: last.source, startedAt: last.startedAt, finishedAt: last.finishedAt } : null,
      assessment: status ? { status: status.assessment.status, detail: status.assessment.detail } : null,
    }, { headers: NO_STORE });
  }

  const outcome = await runMaintenance({ source: sourceOf(req) });
  if (outcome.status === 'skipped') {
    return NextResponse.json(outcome, { headers: NO_STORE });
  }
  const { run } = outcome;
  return NextResponse.json({
    ...outcome.report,
    status: outcome.status,
    run: {
      id: run.id, source: run.source, status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt,
      durationMs: run.durationMs, failedSteps: run.failedSteps, error: run.error, recorded: outcome.recorded,
      steps: run.steps.map((step) => ({ key: step.key, ok: step.ok, ms: step.ms, ...(step.error ? { error: step.error } : {}) })),
    },
  }, { status: outcome.status === 'ok' ? 200 : 500, headers: NO_STORE });
}

export const GET = handle;
export const POST = handle;
