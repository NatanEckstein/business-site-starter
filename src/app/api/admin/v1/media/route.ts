import type { NextRequest } from 'next/server';
import { withAdmin } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import { listMedia, uploadMedia } from '@core/media/service';
import { ADMIN_UPLOAD_TOO_LARGE, MAX_ADMIN_UPLOAD_BYTES } from '@core/media/limits';
import { RATE_LIMITS } from '@core/security/rate-limit';
import { readBounded } from '@core/api/body';
import { enumParam, intParam, stringParam } from '@core/api/params';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withAdmin({ scope: 'media:read' }, async (req) => {
  const url = new URL(req.url);
  const kind = enumParam(url, 'kind', ['image', 'document', 'all'] as const, 'all');
  return apiOk(
    await listMedia({
      search: stringParam(url, 'search'),
      folder: stringParam(url, 'folder', 60),
      kind: kind === 'all' ? undefined : kind,
      limit: intParam(url, 'limit', { fallback: 60, min: 1, max: 200 }),
      offset: intParam(url, 'offset', { fallback: 0, max: 1_000_000 }),
    }),
  );
});

/**
 * Headroom over the file limit for the multipart envelope: boundaries, the alt
 * and caption parts, and the field headers around them. The file limit is the
 * admin's, below Vercel's own 4.5 MB cap on a request (`@core/media/limits`).
 */
const MAX_REQUEST_BYTES = MAX_ADMIN_UPLOAD_BYTES + 64 * 1024;

export const POST = withAdmin({ scope: 'media:write', limit: RATE_LIMITS.upload }, async (req: NextRequest, ctx) => {
  // `content-length` is a claim, and a chunked request does not make one at
  // all. It is worth checking because it rejects the common case before a byte
  // is read, but the body is then counted as it arrives — `formData()` buffers
  // the whole request, so an unbounded one is an out-of-memory away.
  const declared = req.headers.get('content-length');
  if (declared && Number(declared) > MAX_REQUEST_BYTES) return Errors.payloadTooLarge(ADMIN_UPLOAD_TOO_LARGE);

  const bounded = await readBounded(req, MAX_REQUEST_BYTES);
  if (!bounded) return Errors.payloadTooLarge(ADMIN_UPLOAD_TOO_LARGE);

  const form = await new Response(new Uint8Array(bounded), {
    headers: { 'content-type': req.headers.get('content-type') ?? '' },
  }).formData();
  const file = form.get('file');
  if (!(file instanceof File)) return Errors.badRequest('לא נבחר קובץ.');
  if (file.size > MAX_ADMIN_UPLOAD_BYTES) return Errors.payloadTooLarge(ADMIN_UPLOAD_TOO_LARGE);

  const result = await uploadMedia(
    {
      buffer: Buffer.from(await file.arrayBuffer()),
      originalName: file.name,
      declaredMime: file.type,
      alt: String(form.get('alt') ?? ''),
      // Meaningful unless the owner chose "decorative": then no alt text is stored.
      decorative: form.get('decorative') === 'true',
      caption: String(form.get('caption') ?? ''),
      folder: String(form.get('folder') ?? ''),
      visibility: form.get('visibility') === 'private' ? 'private' : 'public',
    },
    ctx.actor(),
  );
  if (!result.ok) return Errors.badRequest(result.error);
  return apiOk({ item: result.item }, { status: 201 });
});
