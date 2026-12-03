import type { NextRequest } from 'next/server';
import { withAdmin, readJson } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import { getAdminSettings, saveSettingsGroup, settingsGroups } from '@core/content/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ group: string }> };

export async function GET(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'settings:read' }, async () => {
    const { group } = await context.params;
    const settings = (await getAdminSettings()) as unknown as Record<string, unknown>;
    if (group === 'all') return apiOk({ settings, groups: settingsGroups });
    if (!settingsGroups.some((g) => g.key === group)) return Errors.notFound('קבוצת ההגדרות');
    return apiOk({ values: settings[group] ?? {} });
  })(req);
}

export async function PUT(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'settings:write' }, async (request, ctx) => {
    const { group } = await context.params;
    const body = await readJson(request);
    if (!body) return Errors.badRequest();
    const values = await saveSettingsGroup(group, (body.values ?? body) as Record<string, unknown>, ctx.actor());
    return apiOk({ values });
  })(req);
}
