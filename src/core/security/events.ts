import 'server-only';
import { and, eq, gte, lt, ne, sql } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import { securityEventCounts, securityEvents } from '@core/db/schema/admin';
import { cutoff, RETENTION } from '@core/util/retention';
import { newId } from './crypto';

/**
 * SECURITY EVENTS — what was tried against the site, kept in a shape that
 * cannot itself be used against the site.
 *
 * Most of these events are caused by requests nobody has to sign in to make: a
 * sign-in callback from a browser that did not start it, a password login in
 * production, a form posted from someone else's page. Recording each one as a row made the log the cheapest way to
 * fill the database: one request, one row, kept forever. Not recording them
 * would hide exactly the attempts the log exists to show. So an event is
 * *counted* every time and *kept verbatim* only a few times:
 *
 *   • every event adds one to its type's counter for the current ten-minute
 *     window, so the total is exact however many arrive;
 *   • it also adds one to its source's counter — the hashed network the
 *     request came from — but a type opens at most `SOURCES_PER_WINDOW` source
 *     counters in a window, so a caller who can vary their address still
 *     cannot create rows faster than that;
 *   • the first `SAMPLES_PER_SOURCE` events of a source are stored whole, and
 *     never more than `SAMPLES_PER_WINDOW` of a type in one window — enough to
 *     see what was tried, and from where, without a row per attempt.
 *
 * Storage therefore grows with the number of windows, never with the number of
 * requests: at most 1 + SOURCES_PER_WINDOW + SAMPLES_PER_WINDOW rows per type
 * per window. What a flood costs the owner is the ten-thousandth identical
 * row, not the knowledge that ten thousand arrived.
 *
 * The bookkeeping is done with conditional, atomic statements — the counter a
 * request increments hands back the claim it was granted — so concurrent
 * requests cannot overrun a budget by more than the few that race it.
 */

export const SECURITY_WINDOW_MS = 10 * 60_000;
/** Events kept verbatim per source per window. */
export const SAMPLES_PER_SOURCE = 3;
/** Events kept verbatim per type per window, whatever the number of sources. */
export const SAMPLES_PER_WINDOW = 20;
/** Source counters a type may open per window. */
export const SOURCES_PER_WINDOW = 100;

/** The source of the per-type total. A network hash is hex, so it can never be this. */
export const ALL_SOURCES = '*';
/** Events whose network is unknown — `TRUSTED_PROXY_COUNT=0`, or an event with no request behind it. */
export const UNKNOWN_SOURCE = '-';

const MAX_DETAIL = 500;

function counterKey(type: string, source: string, windowStart: Date): string {
  return `${type}|${source}|${windowStart.getTime()}`;
}

export async function recordSecurityEvent(type: string, detail: string, ipHash?: string | null): Promise<void> {
  try {
    await ensureAdminSchema();
    const db = adminDb();
    const t = securityEventCounts;
    const now = new Date();
    const windowStart = new Date(now.getTime() - (now.getTime() % SECURITY_WINDOW_MS));
    const source = ipHash || UNKNOWN_SOURCE;
    const text = String(detail ?? '').slice(0, MAX_DETAIL);

    // 1. This source's counter, when it already has one in this window. The
    //    steady state of a flood is this statement and the next, nothing more.
    const [existing] = await db
      .update(t)
      .set({ count: sql`${t.count} + 1`, lastSeenAt: now, lastDetail: text })
      .where(eq(t.key, counterKey(type, source, windowStart)))
      .returning({ count: t.count });
    const newSource = !existing;
    const wantsSample = newSource || existing.count <= SAMPLES_PER_SOURCE;

    // 2. The type's total for the window — always, and exact. The same
    //    statement hands out the window's source counters and sample slots:
    //    a claim is granted when the running number it returns is within budget.
    const [total] = await db
      .insert(t)
      .values({
        key: counterKey(type, ALL_SOURCES, windowStart),
        type,
        source: ALL_SOURCES,
        windowStart,
        count: 1,
        sourceClaims: newSource ? 1 : 0,
        sampleClaims: wantsSample ? 1 : 0,
        firstSeenAt: now,
        lastSeenAt: now,
        lastDetail: text,
      })
      .onConflictDoUpdate({
        target: t.key,
        set: {
          count: sql`${t.count} + 1`,
          sourceClaims: sql`${t.sourceClaims} + ${newSource ? 1 : 0}`,
          sampleClaims: sql`${t.sampleClaims} + ${wantsSample ? 1 : 0}`,
          lastSeenAt: now,
          lastDetail: text,
        },
      })
      .returning({ sourceClaims: t.sourceClaims, sampleClaims: t.sampleClaims });
    if (!total) return;

    // 3. A source seen for the first time in this window gets a counter of its
    //    own while the window has room for one. Past that it is still in the
    //    total; it just is not told apart from the others.
    if (newSource && total.sourceClaims <= SOURCES_PER_WINDOW) {
      await db
        .insert(t)
        .values({
          key: counterKey(type, source, windowStart),
          type,
          source,
          windowStart,
          count: 1,
          firstSeenAt: now,
          lastSeenAt: now,
          lastDetail: text,
        })
        .onConflictDoUpdate({
          target: t.key,
          set: { count: sql`${t.count} + 1`, lastSeenAt: now, lastDetail: text },
        });
    }

    // 4. The event itself, while both this source and this window have
    //    samples left.
    if (wantsSample && total.sampleClaims <= SAMPLES_PER_WINDOW) {
      await db.insert(securityEvents).values({
        id: newId('sec'),
        type,
        detail: text,
        ipHash: ipHash ?? null,
        createdAt: now,
      });
    }
  } catch {
    /* never block the caller */
  }
}

// ── Reading it back ─────────────────────────────────────────────────────────

/** What each event means, for the person reading the System screen. */
export const SECURITY_EVENT_LABELS: Record<string, string> = {
  'api.email_not_allowed': 'חשבון שהוסר מרשימת המנהלים ניסה לפעול',
  'api.cross_origin_write': 'ניסיון שינוי מאתר אחר',
  'api.cross_site': 'בקשה לממשק הניהול מדף באתר אחר או בתת-דומיין שכן',
  'api.csrf_failed': 'בקשת שינוי בלי אסימון אבטחה תקף',
  'form.cross_origin': 'שליחת טופס מאתר אחר',
  'auth.password_blocked': 'ניסיון כניסה בסיסמה, שאינה פעילה כאן',
  'auth.password_failed': 'כניסה בסיסמה נכשלה',
  'auth.password_locked': 'כניסה בסיסמה ננעלה לשעה אחרי סיסמאות שגויות רבות',
  'auth.google_failed': 'כניסה עם Google נכשלה',
  'auth.not_allowed': 'חשבון Google שאינו ברשימת המנהלים ניסה להיכנס',
  'auth.cross_origin': 'ניסיון כניסה או יציאה שנשלח מאתר אחר',
};

export function securityEventLabel(type: string): string {
  return Object.hasOwn(SECURITY_EVENT_LABELS, type) ? SECURITY_EVENT_LABELS[type]! : type;
}

export interface SecuritySummaryRow {
  type: string;
  label: string;
  /** Every event of the type in the period, exactly. */
  count: number;
  /** Distinct known networks among the tracked sources. */
  sources: number;
  lastSeenAt: string;
}

/** The last `hours` of security events, by type, most frequent first. */
export async function securitySummary(hours = 24): Promise<SecuritySummaryRow[]> {
  await ensureAdminSchema();
  const db = adminDb();
  const t = securityEventCounts;
  const since = new Date(Date.now() - hours * 3_600_000 - SECURITY_WINDOW_MS);
  const totals = await db
    .select({
      type: t.type,
      count: sql<number>`sum(${t.count})`,
      lastSeenAt: sql<number>`max(${t.lastSeenAt})`,
    })
    .from(t)
    .where(and(eq(t.source, ALL_SOURCES), gte(t.windowStart, since)))
    .groupBy(t.type);
  const sources = await db
    .select({ type: t.type, sources: sql<number>`count(distinct ${t.source})` })
    .from(t)
    .where(and(ne(t.source, ALL_SOURCES), ne(t.source, UNKNOWN_SOURCE), gte(t.windowStart, since)))
    .groupBy(t.type);
  const sourcesByType = new Map(sources.map((row) => [row.type, Number(row.sources)]));
  return totals
    .map((row) => ({
      type: row.type,
      label: securityEventLabel(row.type),
      count: Number(row.count),
      sources: sourcesByType.get(row.type) ?? 0,
      lastSeenAt: new Date(Number(row.lastSeenAt)).toISOString(),
    }))
    .sort((a, b) => b.count - a.count);
}

/** Remove samples and counters older than the retention window. */
export async function purgeSecurityEvents(days: number = RETENTION.securityEventDays): Promise<number> {
  await ensureAdminSchema();
  const before = cutoff(days);
  const samples = await adminDb().delete(securityEvents).where(lt(securityEvents.createdAt, before));
  const counters = await adminDb().delete(securityEventCounts).where(lt(securityEventCounts.windowStart, before));
  return Number(samples.rowsAffected ?? 0) + Number(counters.rowsAffected ?? 0);
}
