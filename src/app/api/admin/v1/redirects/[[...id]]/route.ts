import type { NextRequest } from 'next/server';
import { withAdmin, readJson } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import { deleteRedirect, listRedirects, upsertRedirect } from '@core/content/entries';
import { writeAudit } from '@core/util/audit';
import { safeRedirectPath } from '@core/security/urls';

/**
 * URL redirects (SEO → הפניות).
 *
 *   GET    /api/admin/v1/redirects        → every rule
 *   POST   /api/admin/v1/redirects        → { fromPath, toPath, note? } add or replace a rule
 *   DELETE /api/admin/v1/redirects/<id>   → remove a rule
 *
 * Renaming a published page adds its redirect automatically
 * (`@core/content/entries`); these are the ones the owner adds by hand, such
 * as old addresses from a previous website.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id?: string[] }> };

export async function GET(req: NextRequest) {
  return withAdmin({ scope: 'seo:read' }, async () => apiOk({ redirects: await listRedirects() }))(req);
}

export async function POST(req: NextRequest) {
  return withAdmin({ scope: 'seo:settings' }, async (request, ctx) => {
    const body = await readJson(request);
    if (!body) return Errors.badRequest();
    // A redirect is applied by the proxy before anything else runs, so a target
    // that leaves the origin would turn the site into a redirector for whoever
    // asked. Both sides must be paths on this site.
    const from = safeRedirectPath(String(body.fromPath ?? ''));
    const to = safeRedirectPath(String(body.toPath ?? ''));
    if (!from || !to) return Errors.badRequest('שני הנתיבים חייבים להיות נתיבים באתר הזה ולהתחיל ב-/.');
    if (from === to) return Errors.badRequest('הנתיבים זהים.');
    await upsertRedirect(from, to, String(body.note ?? ''));
    await writeAudit({
      actorType: ctx.actorType, actorId: ctx.actorId, action: 'redirect.upsert',
      entityType: 'redirect', entityId: from, changes: { to }, ipHash: ctx.ipHash,
    });
    return apiOk({ ok: true }, { status: 201 });
  })(req);
}

export async function DELETE(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'seo:settings' }, async (_request, ctx) => {
    const id = (await context.params).id?.[0];
    if (!id) return Errors.badRequest();
    await deleteRedirect(id);
    await writeAudit({
      actorType: ctx.actorType, actorId: ctx.actorId, action: 'redirect.delete',
      entityType: 'redirect', entityId: id, ipHash: ctx.ipHash,
    });
    return apiOk({ ok: true });
  })(req);
}
