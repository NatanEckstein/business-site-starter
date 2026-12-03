import { type NextRequest, NextResponse } from 'next/server';
import { authStateCookieName, authStateCookieOptions, completeGoogleAuth } from '@core/auth/google';
import { createSession } from '@core/auth/session';
import { isAuthorizedAdminEmail } from '@core/auth/policy';
import { clientIpHash, userAgent } from '@core/util/request';
import { writeAudit } from '@core/util/audit';
import { recordSecurityEvent } from '@core/security/events';
import { adminReturnPath, localRedirect } from '@core/security/redirect';

/**
 * OAuth callback. Two independent gates: Google must confirm the identity, and
 * the address must be on the server-side allow-list. A valid Google account
 * that is not on the list gets the same generic answer as a failed login.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const ipHash = await clientIpHash();

  if (!code || !state) {
    return localRedirect('/admin/login?error=invalid_request');
  }

  // The state must be the one this browser was handed when it started the
  // sign-in; a state that is valid server-side but arrived in another browser
  // is a forged callback, and it is consumed without signing anyone in.
  const startedHere = req.cookies.get(authStateCookieName())?.value === state;
  const result = await completeGoogleAuth(code, state);
  if (!startedHere) {
    await recordSecurityEvent('auth.google_failed', 'state cookie mismatch', ipHash);
    return finish(localRedirect('/admin/login?error=failed'));
  }
  if (!result.ok || !result.identity) {
    await recordSecurityEvent('auth.google_failed', result.error ?? 'unknown', ipHash);
    return finish(localRedirect('/admin/login?error=failed'));
  }

  if (!isAuthorizedAdminEmail(result.identity.email)) {
    await recordSecurityEvent('auth.not_allowed', result.identity.email, ipHash);
    await writeAudit({
      actorType: 'system', actorId: result.identity.email, action: 'auth.denied',
      success: false, ipHash,
    });
    return finish(localRedirect('/admin/login?error=not_allowed'));
  }

  await createSession({
    email: result.identity.email,
    authMethod: 'google',
    ipHash,
    userAgent: await userAgent(),
  });
  await writeAudit({ actorType: 'admin', actorId: result.identity.email, action: 'auth.login', ipHash });

  // Checked again here: what the start route stored and what the callback
  // sends a browser to are two decisions, and both have to be same-origin.
  return finish(localRedirect(adminReturnPath(result.redirectTo), { headers: { 'cache-control': 'no-store' } }));
}

/** The state cookie is single-use: it is cleared whichever way the callback ends. */
function finish(response: NextResponse): NextResponse {
  response.cookies.set(authStateCookieName(), '', authStateCookieOptions(0));
  return response;
}
