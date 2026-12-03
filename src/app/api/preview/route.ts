import { type NextRequest, NextResponse } from 'next/server';
import { draftMode } from 'next/headers';
import { getSession } from '@core/auth/session';
import { isAuthorizedAdminEmail } from '@core/auth/policy';
import { getContentType, entryPath } from '@core/content/registry';
import { getEntry } from '@core/content/entries';
import { localRedirect } from '@core/security/redirect';

/**
 * Draft preview.
 *
 * Not a mock-up of the page — the page itself, rendered from the working copy.
 * That is the only kind of preview worth having: anything that approximates the
 * layout will eventually disagree with it, and the owner will trust the wrong
 * one.
 *
 * Requires an authenticated admin, and enables Next's draft mode, which sets a
 * signed cookie the public pages check before reading the admin database. A
 * visitor without that cookie sees only what is published.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || !isAuthorizedAdminEmail(session.adminEmail)) {
    return localRedirect('/admin/login');
  }

  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'missing id' }, { status: 400 });

  const entry = await getEntry(id);
  if (!entry) return NextResponse.json({ error: 'not found' }, { status: 404 });

  const definition = getContentType(entry.type);
  const target = definition ? entryPath(definition, entry.slug) : null;
  if (!target) {
    return NextResponse.json({ error: 'this content type has no page of its own' }, { status: 400 });
  }

  (await draftMode()).enable();
  return localRedirect(target, { headers: { 'cache-control': 'no-store' } });
}
