import type { NextRequest } from 'next/server';
import { withAdmin, readJson } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import { completeInitialSetup, saveSettingsGroup } from '@core/content/settings';
import { launchReadiness } from '@core/content/readiness';

/**
 * Setup and launch.
 *
 *   GET  /api/admin/v1/setup                      → the launch readiness list
 *   POST /api/admin/v1/setup                      → mark the setup wizard complete
 *   POST /api/admin/v1/setup  { action: 'launch' } → show the site to search engines,
 *                                                   refused while a blocking item is open
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withAdmin({ scope: 'settings:read' }, async () => apiOk({ readiness: await launchReadiness() }))(req);
}

export async function POST(req: NextRequest) {
  return withAdmin({ scope: 'settings:write' }, async (request, ctx) => {
    const body = await readJson(request).catch(() => null);
    if (body && body.action === 'launch') {
      await saveSettingsGroup('seo', { noindexSite: false }, ctx.actor());
      return apiOk({ launched: true });
    }
    if (body && body.action !== undefined) return Errors.badRequest('פעולה לא מוכרת.');
    await completeInitialSetup(ctx.actor());
    return apiOk({ complete: true });
  })(req);
}
