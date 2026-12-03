import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@core/auth/session';
import { isAuthorizedAdminEmail } from '@core/auth/policy';
import { issueCsrfToken } from '@core/security/csrf';
import { errorSummary } from '@core/util/errors';

/**
 * Is this browser still signed in — and with which CSRF token?
 *
 * Asked by an open admin screen, never by an integration: when a tab comes back
 * into view, when a page returns from the back/forward cache, and when a write
 * was refused for its token. A screen opened before the person signed in again
 * holds a token bound to the session that ended; this hands it the current one,
 * so unsaved work can still be saved instead of lost to a reload.
 *
 * The token is readable only by this site's own script: there are no CORS
 * headers, and a request a browser marks as cross-site is refused outright.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store, private' };

export async function GET(req: NextRequest) {
  if (req.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: { code: 'forbidden', message: 'בקשה ממקור לא מורשה.' } }, { status: 403, headers: NO_STORE });
  }
  let session;
  try {
    session = await getSession();
  } catch (error) {
    console.error('[auth] session check failed:', errorSummary(error));
    return NextResponse.json({ error: { code: 'unavailable', message: 'השרת לא זמין כרגע. נסה שוב בעוד רגע.' } }, { status: 503, headers: NO_STORE });
  }
  if (!session || !isAuthorizedAdminEmail(session.adminEmail)) {
    return NextResponse.json({ error: { code: 'unauthorized', message: 'נדרשת התחברות.' } }, { status: 401, headers: NO_STORE });
  }
  return NextResponse.json({ email: session.adminEmail, csrfToken: issueCsrfToken(session.id) }, { headers: NO_STORE });
}
