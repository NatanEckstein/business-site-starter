import { type NextRequest, NextResponse } from 'next/server';
import { STATE_TTL_MS, authStateCookieName, authStateCookieOptions, beginGoogleAuth, redirectUri } from '@core/auth/google';
import { env } from '@core/env';
import { rateLimit, rlKey, RATE_LIMITS } from '@core/security/rate-limit';
import { clientIpHash } from '@core/util/request';
import { adminReturnPath, localRedirect } from '@core/security/redirect';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The address the browser used, as the infrastructure in front of the app
 * reports it. Only ever compared with the configured callback — never used to
 * build a URL — so a forged value can at most cause one extra hop.
 */
function requestHost(req: NextRequest): string {
  return (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(',')[0]!.trim().toLowerCase();
}

export async function GET(req: NextRequest) {
  if (!env.googleConfigured) {
    return localRedirect('/admin/login?error=google_not_configured');
  }
  const requested = adminReturnPath(req.nextUrl.searchParams.get('redirectTo'));

  // Google sends the browser back to one address, the configured callback. A
  // sign-in started at any other — a preview's deployment URL, `www.` when the
  // callback is on the bare domain — leaves its state cookie on a host the
  // callback never sees, and fails with "the sign-in was not completed". So it
  // is moved to the callback's host first, where the whole round trip, and the
  // session it ends in, then happen. `hop` stops a proxy that rewrites Host
  // from turning this into a loop.
  const callback = new URL(redirectUri());
  if (requestHost(req) !== callback.host.toLowerCase() && !req.nextUrl.searchParams.has('hop')) {
    const there = new URL('/api/auth/google/start', callback.origin);
    there.searchParams.set('redirectTo', requested);
    there.searchParams.set('hop', '1');
    return NextResponse.redirect(there, { status: 307, headers: { 'cache-control': 'no-store' } });
  }

  const ipHash = await clientIpHash();
  const limited = await rateLimit({ key: rlKey('auth-start', ipHash ?? 'anon'), ...RATE_LIMITS.login });
  if (!limited.ok) return localRedirect('/admin/login?error=rate_limited');

  const { url, state } = await beginGoogleAuth(requested);
  const response = NextResponse.redirect(url, { headers: { 'cache-control': 'no-store' } });
  response.cookies.set(authStateCookieName(), state, authStateCookieOptions(Math.floor(STATE_TTL_MS / 1000)));
  return response;
}
