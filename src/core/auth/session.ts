import 'server-only';
import { cookies } from 'next/headers';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import { sessions, type SessionRow } from '@core/db/schema/admin';
import { randomToken, sha256 } from '@core/security/crypto';
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS, secureCookies, sessionCookieName } from './policy';

/**
 * Server-side sessions. The browser holds only a high-entropy opaque secret in
 * an HttpOnly cookie; the record lives in the admin database and only its hash
 * is stored, so a database read cannot be replayed as a login.
 *
 * Both an absolute lifetime and an idle timeout apply, and every session can be
 * revoked centrally.
 */

/**
 * The attributes the cookie is set with — and deleted with: a browser ignores a
 * `__Host-` cookie header that lacks `Secure` or `Path=/`, deletions included.
 */
function cookieOptions(maxAgeMs: number) {
  return {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: Math.floor(maxAgeMs / 1000),
  };
}

export async function createSession(params: {
  email: string;
  authMethod: 'google' | 'password';
  ipHash?: string | null;
  userAgent?: string | null;
}): Promise<SessionRow> {
  await ensureAdminSchema();
  const secret = randomToken(32);
  const id = sha256(secret);
  const now = new Date();
  const row = {
    id,
    adminEmail: params.email.toLowerCase(),
    authMethod: params.authMethod,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_MS),
    reauthAt: now,
    ipHash: params.ipHash ?? null,
    userAgent: (params.userAgent ?? '').slice(0, 300),
    revokedAt: null,
  };
  await adminDb().insert(sessions).values(row);
  const jar = await cookies();
  // Signing in again replaces this browser's session rather than adding to
  // it: the one its cookie held is revoked, so its secret — wherever else it
  // may have been copied — stops working now instead of at its idle timeout.
  const previous = jar.get(sessionCookieName())?.value;
  if (previous) {
    await adminDb().update(sessions).set({ revokedAt: now }).where(and(eq(sessions.id, sha256(previous)), isNull(sessions.revokedAt)));
  }
  jar.set(sessionCookieName(), secret, cookieOptions(SESSION_ABSOLUTE_MS));
  return row as SessionRow;
}

export async function getSession(): Promise<SessionRow | null> {
  const jar = await cookies();
  const secret = jar.get(sessionCookieName())?.value;
  if (!secret) return null;

  await ensureAdminSchema();
  const id = sha256(secret);
  const rows = await adminDb()
    .select().from(sessions)
    .where(and(eq(sessions.id, id), isNull(sessions.revokedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;

  const now = Date.now();
  if (row.expiresAt.getTime() < now || now - row.lastSeenAt.getTime() > SESSION_IDLE_MS) {
    await adminDb().update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, id));
    return null;
  }

  // Touch at most once a minute — a session read happens on every admin request.
  if (now - row.lastSeenAt.getTime() > 60_000) {
    await adminDb().update(sessions).set({ lastSeenAt: new Date(now) }).where(eq(sessions.id, id));
  }
  return row;
}

/**
 * Sign this browser out: the cookie is removed first, so it goes even when the
 * database cannot be reached, and then the record is revoked, so the secret
 * stops working anywhere it was copied to. A failed revocation throws — the
 * caller must not report a sign-out that only half happened as complete.
 */
export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const name = sessionCookieName();
  const secret = jar.get(name)?.value;
  jar.set(name, '', cookieOptions(0));
  if (secret) {
    await ensureAdminSchema();
    await adminDb().update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sha256(secret)));
  }
}

/** Revoke every session of an admin — used when access is withdrawn. */
export async function revokeSessionsFor(email: string): Promise<void> {
  await ensureAdminSchema();
  await adminDb().update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.adminEmail, email.toLowerCase()));
}

export async function purgeExpiredSessions(): Promise<number> {
  await ensureAdminSchema();
  const result = await adminDb().delete(sessions).where(lt(sessions.expiresAt, new Date()));
  return Number(result.rowsAffected ?? 0);
}
