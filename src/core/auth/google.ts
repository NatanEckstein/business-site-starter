import 'server-only';
import { and, eq, lt } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import { authStates } from '@core/db/schema/admin';
import { env } from '@core/env';
import { randomToken, sha256 } from '@core/security/crypto';
import { safeInternalPath } from '@core/security/urls';
import { secureCookies } from './policy';

/**
 * Google sign-in, authorisation-code flow with PKCE.
 *
 * `state`, `nonce` and the PKCE verifier are stored server-side for a few
 * minutes and consumed exactly once, so a replayed callback cannot mint a
 * session. The id_token is read only from the token endpoint's own response
 * over TLS, authenticated with the client secret — never from a redirect.
 */

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const STATE_TTL_MS = 10 * 60 * 1000;
/**
 * The browser that started a sign-in is the only one that may finish it. The
 * start route puts the state in this cookie and the callback requires the two
 * to match, so a callback URL handed to someone else's browser — login CSRF —
 * cannot sign that browser in.
 *
 * Over https the name carries the `__Secure-` prefix, so only a secure response
 * — not a sibling subdomain's plain-http one — can set it. (`__Host-` would
 * also forbid the narrow path the cookie is scoped to.)
 */
export function authStateCookieName(): string {
  return secureCookies() ? '__Secure-admin_auth_state' : 'admin_auth_state';
}

/** Set and cleared with the same attributes, as a prefixed cookie requires. */
export function authStateCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: secureCookies(),
    path: '/api/auth/google',
    maxAge: maxAgeSeconds,
  };
}

export function redirectUri(): string {
  return env.GOOGLE_REDIRECT_URI ?? `${env.SITE_URL.replace(/\/$/, '')}/api/auth/google/callback`;
}

function base64url(input: Buffer): string {
  return input.toString('base64url');
}

export interface AuthStart {
  url: string;
  state: string;
}

export async function beginGoogleAuth(redirectTo: string): Promise<AuthStart> {
  if (!env.googleConfigured) throw new Error('התחברות Google אינה מוגדרת בשרת.');
  await ensureAdminSchema();

  const state = randomToken(24);
  const nonce = randomToken(24);
  const codeVerifier = randomToken(48);
  const challenge = base64url(Buffer.from(sha256(codeVerifier), 'hex'));
  const now = new Date();

  await adminDb().insert(authStates).values({
    id: sha256(state),
    nonce,
    codeVerifier,
    // Only same-origin paths are remembered, so the callback cannot be used
    // as an open redirect.
    redirectTo: safeInternalPath(redirectTo, '/admin')!,
    createdAt: now,
    expiresAt: new Date(now.getTime() + STATE_TTL_MS),
  });

  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
    access_type: 'online',
  });
  return { url: `${AUTH_ENDPOINT}?${params.toString()}`, state };
}

export interface GoogleIdentity {
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string;
}

export interface CallbackResult {
  ok: boolean;
  identity?: GoogleIdentity;
  redirectTo?: string;
  error?: string;
}

function decodeIdTokenPayload(idToken: string): Record<string, unknown> | null {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function completeGoogleAuth(code: string, state: string): Promise<CallbackResult> {
  if (!env.googleConfigured) return { ok: false, error: 'התחברות Google אינה מוגדרת.' };
  await ensureAdminSchema();

  const id = sha256(state);
  const rows = await adminDb().select().from(authStates).where(eq(authStates.id, id)).limit(1);
  const stored = rows[0];
  // One-time use: consume the row whatever happens next.
  await adminDb().delete(authStates).where(eq(authStates.id, id));
  await adminDb().delete(authStates).where(lt(authStates.expiresAt, new Date()));

  if (!stored) return { ok: false, error: 'בקשת ההתחברות אינה תקפה. נסה שוב.' };
  if (stored.expiresAt.getTime() < Date.now()) return { ok: false, error: 'בקשת ההתחברות פגה. נסה שוב.' };

  let response: Response;
  try {
    response = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID!,
        client_secret: env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: redirectUri(),
        grant_type: 'authorization_code',
        code_verifier: stored.codeVerifier,
      }),
    });
  } catch {
    return { ok: false, error: 'לא ניתן היה ליצור קשר עם Google.' };
  }

  if (!response.ok) return { ok: false, error: 'ההתחברות נדחתה על ידי Google.' };
  const token = (await response.json()) as { id_token?: string };
  if (!token.id_token) return { ok: false, error: 'תגובת Google חסרה.' };

  const payload = decodeIdTokenPayload(token.id_token);
  if (!payload) return { ok: false, error: 'תגובת Google אינה תקינה.' };
  if (payload.nonce !== stored.nonce) return { ok: false, error: 'אימות ההתחברות נכשל.' };
  if (payload.aud !== env.GOOGLE_CLIENT_ID) return { ok: false, error: 'אימות ההתחברות נכשל.' };
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
    return { ok: false, error: 'אימות ההתחברות נכשל.' };
  }
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
  if (!email) return { ok: false, error: 'לא התקבלה כתובת מייל מ-Google.' };
  // The allow-list is a list of addresses, so an address Google has not
  // verified proves nothing. A missing claim counts as unverified.
  if (payload.email_verified !== true) return { ok: false, error: 'כתובת המייל אינה מאומתת ב-Google.' };

  return {
    ok: true,
    redirectTo: stored.redirectTo || '/admin',
    identity: {
      email,
      emailVerified: true,
      name: typeof payload.name === 'string' ? payload.name : '',
      picture: typeof payload.picture === 'string' ? payload.picture : '',
    },
  };
}

export async function purgeExpiredAuthStates(): Promise<void> {
  await ensureAdminSchema();
  await adminDb().delete(authStates).where(and(lt(authStates.expiresAt, new Date())));
}
