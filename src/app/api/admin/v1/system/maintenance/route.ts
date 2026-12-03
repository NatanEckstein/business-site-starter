import { withAdmin } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import { intParam } from '@core/api/params';
import { maintenanceStatus, runMaintenance } from '@core/jobs/maintenance';

/**
 * Scheduled maintenance as the admin sees it.
 *
 *   GET   how it is going: the assessment shown in "needs attention", the
 *         scheduler this server is set up for, and the latest runs.
 *   POST  run it now. A person in the admin only — an integration that wants
 *         to schedule maintenance calls `/api/cron` with CRON_SECRET, which is
 *         what the run record and the "is it scheduled?" check are about.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = withAdmin({ scope: 'system:read' }, async (req) => {
  const limit = intParam(new URL(req.url), 'limit', { fallback: 10, min: 1, max: 50 });
  return apiOk({ maintenance: await maintenanceStatus(limit) });
});

export const POST = withAdmin({ scope: 'settings:write' }, async (_req, ctx) => {
  if (ctx.actorType !== 'admin') return Errors.forbidden('interactive admin session');
  const outcome = await runMaintenance({ source: 'manual', requestedBy: ctx.email ?? ctx.actorId });
  return apiOk(outcome);
});
