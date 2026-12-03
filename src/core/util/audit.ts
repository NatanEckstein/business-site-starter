import 'server-only';
import { desc, and, eq, like, lt, or, sql, type SQL } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import { auditLog } from '@core/db/schema/admin';
import { newId } from '@core/security/crypto';
import { cutoff, RETENTION } from './retention';
import { errorSummary } from '@core/util/errors';

/**
 * Append-only audit trail. Every administrative write goes through here.
 * Values are summarised, never copied wholesale, and any key that looks like a
 * secret is redacted before it is stored — an audit log is not a place to leak
 * a token.
 *
 * Rows are never edited. They are deleted only by age, after the window in
 * `@core/util/retention` — a window the owner cannot shorten from Settings,
 * because the log is how a misused admin account is reconstructed.
 *
 * Security events — cross-origin writes, failed sign-ins —
 * are recorded by `@core/security/events`, which bounds what an unauthenticated
 * caller can make the database store.
 */

const SECRET_KEY = /(secret|token|password|apikey|api_key|authorization|credential)/i;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return '…';
  if (value === null || typeof value !== 'object') {
    return typeof value === 'string' && value.length > 240 ? `${value.slice(0, 240)}…` : value;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [
      k,
      SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1),
    ]),
  );
}

export interface AuditInput {
  actorType: 'admin' | 'system';
  actorId: string;
  action: string;
  entityType?: string;
  entityId?: string;
  success?: boolean;
  changes?: Record<string, unknown>;
  ipHash?: string | null;
  requestId?: string;
}

export async function writeAudit(input: AuditInput): Promise<void> {
  try {
    await ensureAdminSchema();
    await adminDb().insert(auditLog).values({
      id: newId('aud'),
      actorType: input.actorType,
      actorId: input.actorId.slice(0, 200),
      action: input.action,
      entityType: input.entityType ?? '',
      entityId: input.entityId ?? '',
      success: input.success ?? true,
      changes: JSON.stringify(redact(input.changes ?? {})),
      ipHash: input.ipHash ?? null,
      requestId: input.requestId ?? '',
      createdAt: new Date(),
    });
  } catch (error) {
    // Auditing must never take down the operation it is recording.
    console.error('[audit] failed to write entry:', errorSummary(error));
  }
}

export async function listAudit(params: { limit?: number; entityType?: string; entityId?: string } = {}) {
  await ensureAdminSchema();
  const conditions: SQL[] = [];
  if (params.entityType) conditions.push(eq(auditLog.entityType, params.entityType));
  if (params.entityId) conditions.push(eq(auditLog.entityId, params.entityId));
  return adminDb()
    .select()
    .from(auditLog)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(auditLog.createdAt))
    .limit(Math.min(params.limit ?? 100, 500));
}


export async function listAuditPage(params: { limit?: number; offset?: number; search?: string } = {}) {
  await ensureAdminSchema();
  const conditions: SQL[] = [];
  if (params.search?.trim()) {
    const term = `%${params.search.trim().replace(/[%_]/g, '')}%`;
    const clause = or(
      like(auditLog.action, term),
      like(auditLog.entityType, term),
      like(auditLog.entityId, term),
      like(auditLog.actorId, term),
    );
    if (clause) conditions.push(clause);
  }
  const where = conditions.length ? and(...conditions) : undefined;
  const rows = await adminDb().select().from(auditLog).where(where)
    .orderBy(desc(auditLog.createdAt))
    .limit(Math.min(params.limit ?? 50, 200))
    .offset(params.offset ?? 0);
  const [countRow] = await adminDb().select({ c: sql<number>`count(*)` }).from(auditLog).where(where);
  return { rows, total: Number(countRow?.c ?? 0) };
}

/** Remove audit rows older than the retention window. */
export async function purgeAuditLog(days: number = RETENTION.auditLogDays): Promise<number> {
  await ensureAdminSchema();
  const result = await adminDb().delete(auditLog).where(lt(auditLog.createdAt, cutoff(days)));
  return Number(result.rowsAffected ?? 0);
}
