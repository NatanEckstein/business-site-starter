import { draftMode } from 'next/headers';
import { destroySession, getSession } from '@core/auth/session';
import { isSameOrigin } from '@core/security/csrf';
import { writeAudit } from '@core/util/audit';
import { clientIpHash } from '@core/util/request';
import { localRedirect } from '@core/security/redirect';
import { recordSecurityEvent } from '@core/security/events';
import { errorSummary } from '@core/util/errors';

/**
 * Sign out: the session is revoked on the server, the cookie is removed from
 * the browser, and the browser lands on the login screen saying so.
 *
 * Reached by a plain form, so the answer is always a page. The revocation is
 * what matters — a copied cookie stops working the moment it happens — and
 * when it cannot be done the person is told, rather than shown the same
 * confirmation as a sign-out that worked.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' };

export async function POST() {
  if (!(await isSameOrigin())) {
    // A page on another site cannot sign the owner out either.
    await recordSecurityEvent('auth.cross_origin', 'sign-out from another origin', await clientIpHash()).catch(() => undefined);
    return localRedirect('/admin/login?error=cross_origin', { status: 303, headers: NO_STORE });
  }

  const session = await getSession().catch(() => null);
  // Previewing drafts ends with the session; it needs one anyway.
  (await draftMode()).disable();
  try {
    await destroySession();
  } catch (error) {
    // The cookie is already gone from this browser; the record is not.
    console.error('[auth] sign-out could not revoke the session:', errorSummary(error));
    return localRedirect('/admin/login?error=signout_incomplete', { status: 303, headers: NO_STORE });
  }
  if (session) {
    await writeAudit({
      actorType: 'admin', actorId: session.adminEmail, action: 'auth.logout', ipHash: await clientIpHash(),
    });
  }
  return localRedirect('/admin/login?signed_out=1', { status: 303, headers: NO_STORE });
}
