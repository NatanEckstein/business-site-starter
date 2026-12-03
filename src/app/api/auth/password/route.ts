import { type NextRequest, NextResponse } from 'next/server';
import { env } from '@core/env';
import { isAuthorizedAdminEmail, isPasswordLoginEnabled } from '@core/auth/policy';
import { createSession } from '@core/auth/session';
import { verifyPassword } from '@core/security/crypto';
import { blockedFor, rateLimit, rlKey, RATE_LIMITS } from '@core/security/rate-limit';
import { clientIpHash, userAgent } from '@core/util/request';
import { isSameOrigin } from '@core/security/csrf';
import { writeAudit } from '@core/util/audit';
import { recordSecurityEvent } from '@core/security/events';
import { adminReturnPath, localRedirect } from '@core/security/redirect';
import { readBounded } from '@core/api/body';
import { errorSummary } from '@core/util/errors';

/**
 * Password login for development and preview only.
 *
 * The route itself refuses to work in production — the check is here, on the
 * server, not merely in the UI that renders the form.
 *
 * It is reached by submitting a plain HTML form, so every outcome is a page:
 * a 303 back to the login screen with a reason, or on to the admin. Never a
 * JSON body, and never an unhandled error, which a browser shows as a blank
 * "this page isn't working" with no way back.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_LOGIN_BYTES = 16 * 1024;
/** One counter for the whole site: wrong passwords for allowed addresses, from anywhere. */
const GUESS_KEY = rlKey('password-guesses', 'site');

async function readLoginForm(req: NextRequest): Promise<FormData | null> {
  const raw = await readBounded(req, MAX_LOGIN_BYTES).catch(() => null);
  if (!raw) return null;
  try {
    return await new Response(new Uint8Array(raw), {
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
    }).formData();
  } catch {
    return null;
  }
}

/** Back to the login screen with a reason, keeping where the sign-in was meant to lead. */
function toLogin(error: string, returnTo?: string | null, headers?: HeadersInit): NextResponse {
  const query = new URLSearchParams({ error });
  const next = returnTo ? adminReturnPath(returnTo) : '/admin';
  if (next !== '/admin') query.set('redirectTo', next);
  return localRedirect(`/admin/login?${query.toString()}`, { status: 303, headers: { 'cache-control': 'no-store', ...headers } });
}

export async function POST(req: NextRequest) {
  try {
    return await signIn(req);
  } catch (error) {
    // The reason goes to the server log as a kind, not a message: a failed
    // query's message lists its parameters. The person gets a page.
    console.error('[auth] password sign-in failed:', errorSummary(error));
    return toLogin('server_error');
  }
}

async function signIn(req: NextRequest): Promise<NextResponse> {
  if (!isPasswordLoginEnabled()) {
    await recordSecurityEvent('auth.password_blocked', 'password login is disabled', await clientIpHash());
    // Deliberately indistinguishable from a wrong password: whether this
    // deployment allows password login at all is not something to confirm.
    return toLogin('bad_credentials');
  }
  if (!(await isSameOrigin())) {
    await recordSecurityEvent('auth.cross_origin', 'password sign-in from another origin', await clientIpHash());
    return toLogin('cross_origin');
  }

  const ipHash = await clientIpHash();
  const limited = await rateLimit({ key: rlKey('login', ipHash ?? 'anon'), ...RATE_LIMITS.login });
  if (!limited.ok) {
    return toLogin('rate_limited', null, { 'retry-after': String(Math.ceil(limited.retryAfterMs / 1000)) });
  }

  // A sign-in form is three short fields. The body is counted as it arrives
  // rather than buffered by `formData()`, and anything that is not a form
  // within the ceiling is answered exactly like a wrong password.
  const form = await readLoginForm(req);
  if (!form) {
    await recordSecurityEvent('auth.password_failed', 'malformed request', ipHash);
    return toLogin('bad_credentials');
  }
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  const requested = String(form.get('redirectTo') ?? '');

  const allowed = isAuthorizedAdminEmail(email);
  // While the site-wide guess limit holds, no password is checked at all:
  // otherwise one more attempt would still tell an attacker whether it was right.
  const locked = await blockedFor(GUESS_KEY);
  if (locked > 0) {
    await recordSecurityEvent('auth.password_locked', 'password sign-in locked after many wrong passwords', ipHash);
    return toLogin('rate_limited', requested, { 'retry-after': String(Math.ceil(locked / 1000)) });
  }
  const correct = env.ADMIN_PASSWORD_HASH ? verifyPassword(password, env.ADMIN_PASSWORD_HASH) : false;

  if (!allowed || !correct) {
    await recordSecurityEvent('auth.password_failed', email, ipHash);
    // A guess at the one password: an allowed address with a wrong password.
    if (allowed) await rateLimit({ key: GUESS_KEY, ...RATE_LIMITS.passwordGuesses });
    // One message for both failure modes: never reveal which half was wrong.
    return toLogin('bad_credentials', requested);
  }

  await createSession({ email, authMethod: 'password', ipHash, userAgent: await userAgent() });
  await writeAudit({ actorType: 'admin', actorId: email, action: 'auth.login', changes: { method: 'password' }, ipHash });
  // Back to where the sign-in was asked for, as long as that is somewhere
  // inside the admin.
  return localRedirect(adminReturnPath(requested), { status: 303, headers: { 'cache-control': 'no-store' } });
}
