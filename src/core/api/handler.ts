import 'server-only';
import type { NextRequest, NextResponse } from 'next/server';
import { and, eq, lt } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import { idempotencyKeys } from '@core/db/schema/admin';
import { sha256 } from '@core/security/crypto';
import { rateLimit, rlKey, RATE_LIMITS } from '@core/security/rate-limit';
import { ContentError } from '@core/content/entries';
import { resolveAdminContext, type AdminContext } from './context';
import { apiError, apiOk, Errors } from './response';
import { BodyTooLargeError, MAX_JSON_BODY_BYTES, readBounded, readJsonObject } from './body';
import type { Scope } from './scopes';
import { errorSummary } from '@core/util/errors';

/**
 * One wrapper for every admin API route: authentication, scope check, rate
 * limiting, idempotency and error translation. Route files stay short enough to
 * read at a glance, and no route can forget a check by accident.
 */

export interface RouteOptions {
  /**
   * The authority the route requires before its handler runs. A list means
   * "any of these": a route whose actions need different scopes — create,
   * restore, publish — is still gated on having *some* authority over the
   * resource, and the handler then checks the specific one for its action.
   */
  scope: Scope | readonly Scope[];
  /** Rate-limit preset. Defaults by method. */
  limit?: { limit: number; windowMs: number; blockMs?: number };
  /** Honour an `Idempotency-Key` header for this route. */
  idempotent?: boolean;
}

type Handler = (req: NextRequest, ctx: AdminContext) => Promise<NextResponse>;

export function withAdmin(options: RouteOptions, handler: Handler) {
  return async (req: NextRequest): Promise<NextResponse> => {
    const auth = await resolveAdminContext(req);
    if (!auth.ok) return apiError(auth.status, auth.code, auth.message);
    const ctx = auth.ctx;

    const gate = typeof options.scope === 'string' ? [options.scope] : options.scope;
    if (!gate.some((scope) => ctx.hasScope(scope))) return Errors.forbidden(gate.join(' | '));

    const mutating = !['GET', 'HEAD'].includes(req.method);
    const preset = options.limit ?? (mutating ? RATE_LIMITS.adminWrite : RATE_LIMITS.adminApi);
    const limited = await rateLimit({
      // By route, not by address: with the full path every entry id got a
      // bucket of its own, so editing or deleting many entries was never limited.
      key: rlKey('api', ctx.actorType, ctx.actorId, req.method, routeTemplate(new URL(req.url).pathname)),
      ...preset,
    });
    if (!limited.ok) return Errors.tooMany(limited.retryAfterMs);

    const idempotencyKey = options.idempotent && mutating ? req.headers.get('idempotency-key') : null;
    // Fingerprinting reads the body, and a request can only be cloned while its
    // body is untouched — once the handler has read it, `req.clone()` throws.
    // So it happens once, here, and the id travels to the calls that follow.
    let claim: string | null = null;
    if (idempotencyKey) {
      const fingerprint = await fingerprintRequest(req, ctx, idempotencyKey);
      if (!fingerprint) return Errors.payloadTooLarge();
      const { id, hash } = fingerprint;
      claim = id;
      const answer = await claimIdempotent(req, id, hash);
      if (answer) return answer;
    }

    try {
      const response = await handler(req, ctx);
      if (claim) await recordIdempotent(claim, response.clone());
      return response;
    } catch (error) {
      // A failed request must not hold its key for the next 24 hours: the
      // caller's natural response to an error is to retry it.
      if (claim) await releaseIdempotent(claim);
      return translateError(error, ctx.requestId);
    }
  };
}

/** A path with its ids folded to `:id` – `/api/admin/v1/content/ent_…` → `/api/admin/v1/content/:id`. */
export function routeTemplate(pathname: string): string {
  return pathname.split('/').map((segment) => (/^[a-z]{2,5}_[A-Za-z0-9_-]{6,}$/.test(segment) || /^\d+$/.test(segment) ? ':id' : segment)).join('/');
}

export function translateError(error: unknown, requestId?: string): NextResponse {
  if (error instanceof ContentError) {
    return apiError(error.status, error.code, error.message, error.details, requestId);
  }
  if (error instanceof BodyTooLargeError) return Errors.payloadTooLarge();
  console.error('[api] unhandled error:', errorSummary(error));
  return Errors.server();
}

// ── Idempotency ─────────────────────────────────────────────────────────────

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

async function fingerprintRequest(req: NextRequest, ctx: AdminContext, key: string): Promise<{ id: string; hash: string } | null> {
  const body = await readBounded(req.clone(), MAX_JSON_BODY_BYTES);
  if (body === null) return null;
  return {
    id: sha256(`${ctx.actorType}:${ctx.actorId}:${key}`),
    hash: sha256(`${req.method}:${new URL(req.url).pathname}:${body.toString('utf8')}`),
  };
}

/**
 * Claim the key *before* the handler runs.
 *
 * Recording the result afterwards only covers a retry that arrives once the
 * first request has finished. The case idempotency exists for — a double
 * submit, two clicks, a client retrying a request it thinks has stalled — is
 * concurrent, and two requests that both found no row would both go on to
 * create the entry. The insert below is the lock: the primary key means exactly
 * one of them wins it, and the loser is told the work is already in flight.
 *
 * Returns a response when the caller should not run the handler, or null when
 * it now owns the key.
 */
async function claimIdempotent(req: NextRequest, id: string, hash: string): Promise<NextResponse | null> {
  await ensureAdminSchema();
  const db = adminDb();
  await db.delete(idempotencyKeys).where(lt(idempotencyKeys.expiresAt, new Date()));

  const now = new Date();
  const claimed = await db
    .insert(idempotencyKeys)
    .values({
      key: id,
      method: req.method,
      path: new URL(req.url).pathname,
      requestHash: hash,
      responseStatus: null,
      responseBody: null,
      createdAt: now,
      expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
    })
    .onConflictDoNothing()
    .returning({ key: idempotencyKeys.key });

  if (claimed.length > 0) return null;

  const rows = await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, id)).limit(1);
  const row = rows[0];
  // Expired between the two statements: nobody holds it, so carry on.
  if (!row) return null;
  if (row.requestHash !== hash) {
    return apiError(409, 'idempotency_mismatch', 'מפתח הייחודיות כבר שימש לבקשה אחרת.');
  }
  if (row.responseStatus == null) {
    return apiError(409, 'idempotency_in_progress', 'בקשה זהה עדיין מעובדת.');
  }
  return apiOk(JSON.parse(row.responseBody ?? 'null'), { status: row.responseStatus, headers: { 'idempotent-replay': 'true' } });
}

/** Store the outcome against a claim this request already owns. */
async function recordIdempotent(id: string, response: Response): Promise<void> {
  try {
    const body = (await response.text()).slice(0, 200_000);
    await adminDb()
      .update(idempotencyKeys)
      .set({ responseStatus: response.status, responseBody: body })
      .where(eq(idempotencyKeys.key, id));
  } catch {
    /* never fail a successful write because its receipt could not be stored */
  }
}

/** Give the claim back, so the caller can retry after a failure. */
async function releaseIdempotent(id: string): Promise<void> {
  try {
    await adminDb().delete(idempotencyKeys).where(eq(idempotencyKeys.key, id));
  } catch {
    /* the row expires by itself */
  }
}

/**
 * Parse a JSON body defensively. Returns null when it is not an object. A body
 * over the ceiling throws, and `withAdmin` answers 413.
 */
export async function readJson(req: NextRequest): Promise<Record<string, unknown> | null> {
  return readJsonObject(req);
}

export { and, eq };
