import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { idempotencyKeys } from '@core/db/schema/admin';
import { isAuthorizedAdminEmail, isPasswordLoginEnabled, SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from '@core/auth/policy';
import { ALL_SCOPES, expandScopes, hasScope, isScope, missingScopes, SCOPES } from '@core/api/scopes';
import { purgeExpiredSessions } from '@core/auth/session';
import { redirectUri } from '@core/auth/google';
import { env, resetEnvCache } from '@core/env';
import { rateLimit, rlKey } from '@core/security/rate-limit';

/**
 * Authorisation. The rules that decide who may do what — tested directly,
 * because "the UI does not show the button" is not a control.
 */

beforeAll(async () => {
  await ensureSchemas();
});

describe('admin allow-list', () => {
  it('accepts a listed address regardless of case or spacing', () => {
    expect(isAuthorizedAdminEmail('owner@example.com')).toBe(true);
    expect(isAuthorizedAdminEmail('  OWNER@Example.com ')).toBe(true);
    expect(isAuthorizedAdminEmail('second@example.com')).toBe(true);
  });

  it('rejects anything else, including near misses and empties', () => {
    expect(isAuthorizedAdminEmail('owner@example.com.evil.test')).toBe(false);
    expect(isAuthorizedAdminEmail('attacker@example.com')).toBe(false);
    expect(isAuthorizedAdminEmail('')).toBe(false);
    expect(isAuthorizedAdminEmail(null)).toBe(false);
    expect(isAuthorizedAdminEmail(undefined)).toBe(false);
  });
});

describe('login policy', () => {
  it('disables password login without a hash', () => {
    expect(isPasswordLoginEnabled()).toBe(false);
  });

  it('never enables password login in production, even with a hash present', () => {
    const previousEnv = process.env.APP_ENV;
    const previousHash = process.env.ADMIN_PASSWORD_HASH;
    try {
      process.env.APP_ENV = 'production';
      process.env.ADMIN_PASSWORD_HASH = 'scrypt:abc:def';
      process.env.SESSION_SECRET = 'a-production-secret-that-is-long-enough-xx'; // secret-scan: allow — fake value for tests
      resetEnvCache();
      expect(env.passwordLoginEnabled).toBe(false);
      expect(env.problems.some((problem) => problem.name === 'ADMIN_PASSWORD_HASH')).toBe(true);
    } finally {
      process.env.APP_ENV = previousEnv;
      if (previousHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
      else process.env.ADMIN_PASSWORD_HASH = previousHash;
      process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough-123456'; // secret-scan: allow — fake value for tests
      resetEnvCache();
    }
  });

  it('keeps sessions short-lived and idle-limited', () => {
    expect(SESSION_ABSOLUTE_MS).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    expect(SESSION_IDLE_MS).toBeLessThan(SESSION_ABSOLUTE_MS);
  });

  it('derives the OAuth redirect from the configured site URL', () => {
    expect(redirectUri()).toBe('https://test.example.com/api/auth/google/callback');
  });
});

describe('scopes', () => {
  it('gives a signed-in admin every scope there is', () => {
    expect(ALL_SCOPES).toEqual([...SCOPES]);
    for (const scope of SCOPES) expect(hasScope(ALL_SCOPES, scope)).toBe(true);
  });

  it('ignores an unknown scope instead of trusting it', () => {
    expect(isScope('content:read')).toBe(true);
    expect(isScope('everything')).toBe(false);
    expect([...expandScopes(['content:read', 'admin:root'])]).toEqual(['content:read']);
    expect(hasScope(['admin:root'], 'content:read')).toBe(false);
  });

  it('lets a broad scope imply exactly the narrow ones it covers, one level deep', () => {
    expect(hasScope(['content:write'], 'content:create')).toBe(true);
    expect(hasScope(['content:write'], 'seo:write')).toBe(true);
    expect(hasScope(['content:write'], 'content:publish')).toBe(false);
    expect(hasScope(['settings:write'], 'seo:settings')).toBe(true);
    expect(hasScope(['settings:write'], 'submissions:read')).toBe(false);
    expect(missingScopes(['content:read'], ['content:read', 'content:publish', 'export:read'])).toEqual(['content:publish', 'export:read']);
  });
});

describe('rate limiting', () => {
  it('counts a burst of parallel requests, not just the ones that raced last', async () => {
    const key = `burst-${Date.now()}`;
    await rateLimit({ key, limit: 5, windowMs: 60_000 });
    const results = await Promise.all(Array.from({ length: 12 }, () => rateLimit({ key, limit: 5, windowMs: 60_000 })));
    expect(results.filter((r) => r.ok).length).toBeLessThanOrEqual(4);
    expect((await rateLimit({ key, limit: 5, windowMs: 60_000 })).ok).toBe(false);
  });

  it('allows up to the limit and then blocks', async () => {
    const key = rlKey('test', Math.random().toString(36));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await rateLimit({ key, limit: 3, windowMs: 60_000 })).ok).toBe(true);
    }
    const blocked = await rateLimit({ key, limit: 3, windowMs: 60_000 });
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
  });

  it('keeps separate buckets per key', async () => {
    const a = rlKey('bucket-a', Math.random().toString(36));
    const b = rlKey('bucket-b', Math.random().toString(36));
    await rateLimit({ key: a, limit: 1, windowMs: 60_000 });
    expect((await rateLimit({ key: a, limit: 1, windowMs: 60_000 })).ok).toBe(false);
    expect((await rateLimit({ key: b, limit: 1, windowMs: 60_000 })).ok).toBe(true);
  });

  it('applies a lockout once configured', async () => {
    const key = rlKey('lockout', Math.random().toString(36));
    await rateLimit({ key, limit: 1, windowMs: 60_000, blockMs: 120_000 });
    const blocked = await rateLimit({ key, limit: 1, windowMs: 60_000, blockMs: 120_000 });
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(60_000);
  });
});

describe('session maintenance', () => {
  it('purges expired rows without failing on an empty table', async () => {
    await expect(purgeExpiredSessions()).resolves.toBeTypeOf('number');
  });
});

/**
 * Idempotency keys are claimed before the handler runs, so that two concurrent
 * submissions of the same request cannot both create an entry. The lock is the
 * table's primary key, and the whole scheme rests on one driver behaviour:
 * an insert that hits the conflict must return no rows, so the loser can tell
 * it did not win the claim. Asserted here because a silent change in that
 * behaviour would turn the lock into a no-op with nothing else failing.
 */
describe('idempotency key claiming', () => {
  it('lets exactly one writer claim a key', async () => {
    const db = adminDb();
    const key = `claim-test-${Date.now()}`;
    const row = {
      key,
      method: 'POST',
      path: '/api/admin/v1/content/post',
      requestHash: 'hash-a',
      responseStatus: null,
      responseBody: null,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };

    const first = await db.insert(idempotencyKeys).values(row).onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    expect(first).toHaveLength(1);

    const second = await db.insert(idempotencyKeys).values(row).onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    expect(second).toHaveLength(0);

    // The loser reads the claim and finds it still in flight.
    const [claim] = await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key)).limit(1);
    expect(claim?.responseStatus).toBeNull();

    // Releasing it after a failure frees the key for a retry.
    await db.delete(idempotencyKeys).where(eq(idempotencyKeys.key, key));
    const retry = await db.insert(idempotencyKeys).values(row).onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    expect(retry).toHaveLength(1);
    await db.delete(idempotencyKeys).where(eq(idempotencyKeys.key, key));
  });
});

/**
 * The trap that made idempotency a no-op for as long as it existed.
 *
 * Fingerprinting a request reads its body, and a `Request` can only be cloned
 * while its body is untouched. Doing it again after the handler has read the
 * body throws `TypeError: unusable` — which a `catch` around "store the
 * receipt" swallows, so the outcome is never recorded, every retry re-runs the
 * write, and nothing anywhere reports a problem. The fingerprint is therefore
 * taken once, before the handler runs.
 */
describe('request cloning', () => {
  it('cannot be cloned once the body has been read', async () => {
    const request = new Request('http://example.test/x', { method: 'POST', body: '{"a":1}' });

    // Before: fine — this is where the fingerprint is taken.
    expect(await request.clone().text()).toBe('{"a":1}');

    await request.text(); // the handler reading its body
    expect(() => request.clone()).toThrow();
  });

  it('takes the fingerprint before the handler, not after', () => {
    const source = readFileSync('src/core/api/handler.ts', 'utf8');
    // Just the body of `withAdmin`, so the helpers declared below it do not
    // count as a second fingerprinting.
    const wrapper = source.slice(
      source.indexOf('export function withAdmin'),
      source.indexOf('export function translateError'),
    );
    const fingerprintAt = wrapper.indexOf('fingerprintRequest(');
    const handlerAt = wrapper.indexOf('await handler(req, ctx)');

    expect(fingerprintAt).toBeGreaterThan(-1);
    expect(handlerAt).toBeGreaterThan(-1);
    expect(fingerprintAt).toBeLessThan(handlerAt);
    expect(wrapper.slice(handlerAt)).not.toContain('fingerprintRequest(');
  });
});
