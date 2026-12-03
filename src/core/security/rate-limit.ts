import 'server-only';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import { rateLimits } from '@core/db/schema/admin';
import { env } from '@core/env';
import { RETENTION } from '@core/util/retention';

/**
 * Fixed-window rate limiter backed by the admin database, with an optional
 * lockout once the limit is exceeded (progressive delay against brute force).
 *
 * Keys are composed from several dimensions — IP, actor, action — so one abuser
 * cannot lock out everyone else.
 */

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  retryAfterMs: number;
}

export interface RateLimitOptions {
  key: string;
  limit: number;
  windowMs: number;
  /** Lockout applied once the limit is exceeded. */
  blockMs?: number;
}

export function rlKey(...parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(':').slice(0, 180);
}

export async function rateLimit(opts: RateLimitOptions): Promise<RateLimitResult> {
  if (env.DISABLE_RATE_LIMIT) return { ok: true, remaining: opts.limit, retryAfterMs: 0 };

  await ensureAdminSchema();
  const db = adminDb();
  const now = Date.now();
  const nowAt = new Date(now);
  const expired = new Date(now - opts.windowMs);

  // One statement decides and counts: a new key starts at 1, a closed window
  // starts again at 1, a key that is blocked is left as it is, and anything
  // else adds one. Reading the row first and writing it afterwards let a
  // parallel burst on a new or expired key through whole – every request saw
  // "no window" and reset the count to 1.
  const blocked = sql`(${rateLimits.blockedUntil} IS NOT NULL AND ${rateLimits.blockedUntil} > ${now})`;
  const closed = sql`(${rateLimits.windowStart} <= ${expired.getTime()})`;
  const [row] = await db
    .insert(rateLimits)
    .values({ key: opts.key, count: 1, windowStart: nowAt, blockedUntil: null })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`CASE WHEN ${blocked} THEN ${rateLimits.count} WHEN ${closed} THEN 1 ELSE ${rateLimits.count} + 1 END`,
        windowStart: sql`CASE WHEN NOT ${blocked} AND ${closed} THEN ${now} ELSE ${rateLimits.windowStart} END`,
        blockedUntil: sql`CASE WHEN ${blocked} THEN ${rateLimits.blockedUntil} ELSE NULL END`,
      },
    })
    .returning({ count: rateLimits.count, windowStart: rateLimits.windowStart, blockedUntil: rateLimits.blockedUntil });

  if (row?.blockedUntil && row.blockedUntil.getTime() > now) {
    return { ok: false, remaining: 0, retryAfterMs: row.blockedUntil.getTime() - now };
  }
  const count = row?.count ?? 1;
  const windowStart = row?.windowStart?.getTime() ?? now;
  if (count <= opts.limit) return { ok: true, remaining: opts.limit - count, retryAfterMs: 0 };

  // Over the limit. With a lockout, block the key from now on – once: the
  // requests that race this one past the limit do not extend it.
  if (opts.blockMs) {
    const blockedUntil = new Date(now + opts.blockMs);
    await db.update(rateLimits).set({ blockedUntil })
      .where(and(eq(rateLimits.key, opts.key), or(isNull(rateLimits.blockedUntil), lt(rateLimits.blockedUntil, nowAt))));
    return { ok: false, remaining: 0, retryAfterMs: opts.blockMs };
  }
  return { ok: false, remaining: 0, retryAfterMs: Math.max(0, windowStart + opts.windowMs - now) };
}

/**
 * How long a key stays blocked, in milliseconds (0 when it is not), without
 * counting a request against it – for a limit that counts only failures.
 */
export async function blockedFor(key: string): Promise<number> {
  if (env.DISABLE_RATE_LIMIT) return 0;
  await ensureAdminSchema();
  const [row] = await adminDb().select({ blockedUntil: rateLimits.blockedUntil }).from(rateLimits).where(eq(rateLimits.key, key)).limit(1);
  const until = row?.blockedUntil?.getTime() ?? 0;
  return Math.max(0, until - Date.now());
}

/**
 * Counters that can no longer affect anything: their window closed long ago
 * and they block nobody. Every per-address limit leaves one row per address,
 * so without this the table grows with every visitor the site ever had.
 */
export async function purgeRateLimits(hours: number = RETENTION.rateLimitHours): Promise<number> {
  await ensureAdminSchema();
  const now = Date.now();
  const result = await adminDb().delete(rateLimits).where(and(
    lt(rateLimits.windowStart, new Date(now - hours * 3_600_000)),
    or(isNull(rateLimits.blockedUntil), lt(rateLimits.blockedUntil, new Date(now))),
  ));
  return Number(result.rowsAffected ?? 0);
}

/** Sensible presets so each call site does not invent its own numbers. */
export const RATE_LIMITS = {
  login: { limit: 8, windowMs: 10 * 60_000, blockMs: 15 * 60_000 },
  /**
   * Wrong passwords for allowed addresses, from anywhere. One password covers
   * every allowed address, so the per-network limit alone let an attacker
   * with many networks (an IPv6 /48 is 65,536 of them) guess on. This one
   * counts the guesses themselves: thirty an hour, then password sign-in
   * waits an hour. Signing in with Google is not affected.
   */
  passwordGuesses: { limit: 30, windowMs: 60 * 60_000, blockMs: 60 * 60_000 },
  /** Enquiries that passed validation, per network and form. */
  publicForm: { limit: 5, windowMs: 10 * 60_000, blockMs: 20 * 60_000 },
  /**
   * Every POST to a form, per network, before anything is read. Generous and
   * without a lockout: a visitor fixing a field, or many visitors behind one
   * mobile carrier address, never reach it; a script hammering the endpoint does.
   */
  formPost: { limit: 30, windowMs: 10 * 60_000 },
  /**
   * Valid enquiries per IPv6 /48 and form, beside the per-/64 limit: one
   * customer's allocation is 65,536 /64s. No lockout — a /48 can be one office.
   */
  publicFormWide: { limit: 10, windowMs: 10 * 60_000 },
  /**
   * When the visitor's address is unknown (`TRUSTED_PROXY_COUNT=0`, a missing
   * header) every visitor shares one bucket. The per-network presets would
   * then let one caller lock everyone out — 5 enquiries and a 20-minute block —
   * so the shared bucket is wider and never blocks beyond its window.
   */
  publicFormShared: { limit: 30, windowMs: 10 * 60_000 },
  formPostShared: { limit: 300, windowMs: 10 * 60_000 },
  adminApi: { limit: 240, windowMs: 60_000 },
  adminWrite: { limit: 60, windowMs: 60_000 },
  upload: { limit: 30, windowMs: 10 * 60_000 },
} as const;
