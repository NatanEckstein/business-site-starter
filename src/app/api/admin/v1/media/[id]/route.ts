import type { NextRequest } from 'next/server';
import { withAdmin, readJson } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import { deleteMedia, getMedia, mediaUsage, updateMedia } from '@core/media/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'media:read' }, async () => {
    const { id } = await context.params;
    const item = await getMedia(id);
    if (!item) return Errors.notFound('הקובץ');
    return apiOk({ item, usage: await mediaUsage(id) });
  })(req);
}

export async function PATCH(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'media:write' }, async (request, ctx) => {
    const { id } = await context.params;
    const body = await readJson(request);
    if (!body) return Errors.badRequest();
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
    const flag = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
    const item = await updateMedia(
      id,
      { alt: text(body.alt), decorative: flag(body.decorative), caption: text(body.caption), folder: text(body.folder) },
      ctx.actor(),
    );
    if (!item) return Errors.notFound('הקובץ');
    return apiOk({ item });
  })(req);
}

export async function DELETE(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'media:write' }, async (_request, ctx) => {
    const { id } = await context.params;
    const removed = await deleteMedia(id, ctx.actor());
    if (!removed) return Errors.notFound('הקובץ');
    return apiOk({ ok: true });
  })(req);
}
