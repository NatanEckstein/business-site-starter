import { type NextRequest, NextResponse } from 'next/server';
import { getObject, signedUrlFor, storageMode } from '@core/media/storage';
import { mediaHeaders } from '@core/media/serving';
import { getSession } from '@core/auth/session';
import { isAuthorizedAdminEmail } from '@core/auth/policy';

/**
 * Serves uploaded files.
 *
 * Public objects are served directly and cached hard — their keys are random
 * and immutable. Private objects require an authenticated admin and are handed
 * back as a short-lived signed URL where the storage provider supports one, so
 * the file itself never flows through the application.
 *
 * What may render inline and what must be downloaded is decided by
 * `@core/media/serving`, not here, so every path that hands back a stored
 * object answers the question the same way.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const [visibility, ...rest] = path;
  const key = rest.join('/');

  if ((visibility !== 'public' && visibility !== 'private') || !key) {
    return new NextResponse(null, { status: 404 });
  }
  // Path traversal is rejected outright rather than normalised away.
  if (key.includes('..') || key.startsWith('/')) return new NextResponse(null, { status: 400 });

  if (visibility === 'private') {
    const session = await getSession();
    if (!session || !isAuthorizedAdminEmail(session.adminEmail)) {
      return new NextResponse(null, { status: 404 });
    }
    if (storageMode() === 's3') {
      const url = await signedUrlFor(key, 120);
      if (url) return NextResponse.redirect(url, 302);
    }
  }

  const object = await getObject(key, visibility);
  if (!object) return new NextResponse(null, { status: 404 });

  return new NextResponse(new Uint8Array(object.body), {
    headers: mediaHeaders({
      contentType: object.contentType,
      length: object.body.length,
      visibility,
      key,
    }),
  });
}
