import { withAdmin } from '@core/api/handler';
import { apiOk } from '@core/api/response';
import { runSystemReport } from '@core/util/health';
import { listAudit } from '@core/util/audit';
import { securitySummary } from '@core/security/events';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withAdmin({ scope: 'system:read' }, async (req) => {
  const url = new URL(req.url);
  const report = await runSystemReport();
  const audit = url.searchParams.get('audit') === 'true' ? await listAudit({ limit: 100 }) : undefined;
  // Counts of refused requests in the last day — never the samples, whose
  // details can hold an address someone tried to sign in with.
  const security = await securitySummary(24);
  return apiOk({ report, audit, security });
});
