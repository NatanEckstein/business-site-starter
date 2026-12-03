import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { callRoute, cookieWrites, draftModeEnabled, setRequestContext } from './helpers/route-harness';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { eq } from 'drizzle-orm';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { adminDb, ensureSchemas } from '@core/db/client';
import { sessions } from '@core/db/schema/admin';
import { env, resetEnvCache } from '@core/env';
import { sessionCookieName } from '@core/auth/policy';
import { createSession, getSession } from '@core/auth/session';
import { verifyCsrfToken } from '@core/security/csrf';
import { SYSTEM_ACTOR, createEntry } from '@core/content/entries';
import { readEntry } from '@core/content/render';
import { errorSummary } from '@core/util/errors';
import { AdminShell } from '@core/admin/AdminShell';

import * as sessionRoute from '../src/app/api/auth/session/route';
import * as logoutRoute from '../src/app/api/auth/logout/route';
import LoginPage from '../src/app/admin/login/page';

/**
 * REGRESSIONS FROM THE SECOND PASS OVER SESSIONS AND ENVIRONMENTS.
 *
 * Each block failed, or could not have been written, before its fix: drafts
 * served to any browser holding Next's draft-mode cookie, a sign-in that left
 * the browser's previous session valid, an open screen with no way to renew a
 * CSRF token, database values in the server log, and the admin banner reading
 * the host's variables instead of APP_ENV.
 */

const SITE = 'https://test.example.com';

beforeAll(async () => {
  await ensureSchemas();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function signedIn(email = 'owner@example.com'): Promise<{ cookie: Record<string, string>; id: string }> {
  cookieWrites.length = 0;
  setRequestContext();
  const row = await createSession({ email, authMethod: 'password' });
  const written = cookieWrites.filter((write) => write.name === sessionCookieName()).at(-1)!;
  return { cookie: { [written.name]: written.value }, id: row.id };
}

const revokedAt = async (id: string) =>
  (await adminDb().select().from(sessions).where(eq(sessions.id, id)))[0]?.revokedAt ?? null;

/** Every string inside a React element tree. */
function textOf(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: unknown } }).props.children);
  return '';
}

async function withEnv<T>(patch: Record<string, string | undefined>, run: () => Promise<T> | T): Promise<T> {
  const before: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(patch)) {
    before[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetEnvCache();
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetEnvCache();
  }
}

// ── Draft preview needs a session, not just a cookie ────────────────────────

describe('previewing drafts', () => {
  let slug = '';
  beforeAll(async () => {
    const entry = await createEntry('page', {
      slug: `unpublished-${Date.now()}`, title: 'Unpublished draft', data: { body: 'not for visitors' },
    } as never, SYSTEM_ACTOR, { skipValidation: true });
    slug = entry.slug;
  });

  it('shows a draft to a browser in draft mode with a live admin session', async () => {
    const { cookie } = await signedIn();
    setRequestContext({ cookies: cookie, draft: true });
    expect((await readEntry('page', slug))?.title).toBe('Unpublished draft');
  });

  /**
   * Next's draft-mode cookie is one value per build, shared by every admin,
   * kept until the browser closes. Before this, holding it was enough: after
   * signing out, or copied into a browser that never signed in, it served
   * unpublished drafts.
   */
  it('shows nothing unpublished to draft mode without a session', async () => {
    setRequestContext({ draft: true });
    expect(await readEntry('page', slug)).toBeNull();
  });

  it('shows nothing unpublished once the session has been revoked', async () => {
    const { cookie } = await signedIn();
    setRequestContext({ cookies: cookie, headers: { host: 'test.example.com', origin: SITE } });
    await logoutRoute.POST();
    setRequestContext({ cookies: cookie, draft: true });
    expect(await readEntry('page', slug)).toBeNull();
  });

  it('ends draft mode when the person signs out', async () => {
    const { cookie } = await signedIn();
    setRequestContext({ cookies: cookie, headers: { host: 'test.example.com', origin: SITE }, draft: true });
    await logoutRoute.POST();
    expect(draftModeEnabled()).toBe(false);
  });
});

// ── Signing in again ────────────────────────────────────────────────────────

describe('signing in again on the same browser', () => {
  it('revokes the session the browser held before, so its secret stops working now', async () => {
    const first = await signedIn();
    setRequestContext({ cookies: first.cookie });
    await createSession({ email: 'owner@example.com', authMethod: 'password' });
    expect(await revokedAt(first.id)).toBeInstanceOf(Date);
    setRequestContext({ cookies: first.cookie });
    expect(await getSession()).toBeNull();
  });

  it('sends a visitor who is already signed in on to the screen the sign-in was for', async () => {
    const { cookie } = await signedIn();
    setRequestContext({ cookies: cookie });
    await expect(LoginPage({ searchParams: Promise.resolve({ redirectTo: '/admin/inbox?status=new' }) }))
      .rejects.toMatchObject({ digest: expect.stringContaining(';/admin/inbox?status=new;') });
    // And never back to the login screen itself, which would loop.
    await expect(LoginPage({ searchParams: Promise.resolve({ redirectTo: '/admin/login' }) }))
      .rejects.toMatchObject({ digest: expect.stringMatching(/;\/admin;/) });
  });
});

// ── The session endpoint an open screen asks ───────────────────────────────

describe('GET /api/auth/session', () => {
  it('answers 401 without a session, and is never cached', async () => {
    const result = await callRoute(sessionRoute.GET as never, `${SITE}/api/auth/session`, {});
    expect(result.status).toBe(401);
    expect(result.headers['cache-control']).toContain('no-store');
  });

  /**
   * A CSRF token is bound to the session that issued it and lasts three hours.
   * An admin screen got one when it was first loaded and never another: after
   * three hours in one tab, or after signing in again in another, every save
   * failed with "refresh the page" — and refreshing threw the work away.
   */
  it('hands an open screen the current session\'s CSRF token', async () => {
    const { cookie, id } = await signedIn();
    const result = await callRoute(sessionRoute.GET as never, `${SITE}/api/auth/session`, {}, { cookies: cookie });
    expect(result.status).toBe(200);
    expect(result.body.email).toBe('owner@example.com');
    expect(verifyCsrfToken(String(result.body.csrfToken), id)).toBe(true);
    expect(result.headers['cache-control']).toContain('no-store');
    expect(result.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses a request the browser marks as cross-site', async () => {
    const { cookie } = await signedIn();
    const result = await callRoute(sessionRoute.GET as never, `${SITE}/api/auth/session`, {}, {
      cookies: cookie, headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(result.status).toBe(403);
    expect(result.body.csrfToken).toBeUndefined();
  });
});

// ── What a failure may say in the log ───────────────────────────────────────

describe('server logs', () => {
  /** A real failed insert, through the real driver. */
  async function failedInsert(): Promise<unknown> {
    const dir = mkdtempSync(path.join(tmpdir(), 'drizzle-log-'));
    const client = createClient({ url: `file:${path.join(dir, 'log.db')}` });
    const table = sqliteTable('enquiries', { id: text('id').primaryKey(), phone: text('phone').notNull() });
    await client.execute('CREATE TABLE enquiries (id text primary key, phone text not null)');
    const db = drizzle(client);
    await db.insert(table).values({ id: 'one', phone: '050-1111111' });
    try {
      await db.insert(table).values({ id: 'one', phone: '050-2222222' });
    } catch (error) {
      return error;
    }
    throw new Error('the insert was expected to fail');
  }

  it('names the kind of failure and the statement, never a value', async () => {
    const error = await failedInsert();
    // The proof that the message itself is unsafe to log.
    expect((error as Error).message).toContain('050-2222222');
    const summary = errorSummary(error);
    expect(summary).toContain('insert into "enquiries"');
    expect(summary).not.toContain('050-2222222');
    expect(summary).not.toContain('params');
    expect(errorSummary(new SyntaxError('Unexpected token, "password=hunter2" is not valid JSON'))).toBe('SyntaxError');
  });

  it('is how every server log line in the engine reports an error', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) {
          for (const line of readFileSync(full, 'utf8').split('\n')) {
            if (/console\.(error|warn|info|log)\(/.test(line) && /\.message\b|String\(error|\berror\)\s*;?\s*$/.test(line)) {
              offenders.push(`${path.relative(process.cwd(), full)}: ${line.trim()}`);
            }
          }
        }
      }
    };
    walk(path.join(process.cwd(), 'src'));
    expect(offenders).toEqual([]);
  });
});

// ── Environments ────────────────────────────────────────────────────────────

describe('environment differences', () => {
  it('labels the admin from APP_ENV, whatever the host\'s own variables say', async () => {
    await withEnv({ APP_ENV: 'preview', VERCEL_ENV: undefined }, () => {
      expect(textOf(AdminShell({ email: 'owner@example.com', children: null }))).toContain('סביבת תצוגה מקדימה');
    });
    await withEnv({ APP_ENV: 'development', VERCEL_ENV: 'preview' }, () => {
      const text = textOf(AdminShell({ email: 'owner@example.com', children: null }));
      expect(text).toContain('סביבת פיתוח');
      expect(text).not.toContain('סביבת תצוגה מקדימה');
    });
    await withEnv({ APP_ENV: 'production', SESSION_SECRET: 'a-production-secret-that-is-long-enough-1234567' }, () => { // secret-scan: allow — fake value for tests
      expect(textOf(AdminShell({ email: 'owner@example.com', children: null }))).not.toMatch(/סביבת (פיתוח|תצוגה מקדימה)/);
    });
  });

  it('warns when a Vercel deployment still has the development SITE_URL', async () => {
    await withEnv({ APP_ENV: 'preview', VERCEL: '1', SITE_URL: undefined }, () => {
      expect(env.SITE_URL).toBe('http://localhost:3000');
      expect(env.problems.some((problem) => problem.name === 'SITE_URL' && problem.level === 'warning')).toBe(true);
    });
    await withEnv({ APP_ENV: 'preview', VERCEL: undefined, SITE_URL: undefined }, () => {
      expect(env.problems.some((problem) => problem.name === 'SITE_URL')).toBe(false);
    });
  });

  it('switches the password form off for a hash that could never match, and says why', async () => {
    await withEnv({ APP_ENV: 'preview', ADMIN_PASSWORD_HASH: 'paste-the-hash-here' }, () => {
      expect(env.passwordLoginEnabled).toBe(false);
      expect(env.passwordHashMalformed).toBe(true);
      expect(env.problems.some((problem) => problem.name === 'ADMIN_PASSWORD_HASH')).toBe(true);
    });
  });

  it('shows the reason on the login screen when nobody could sign in', async () => {
    await withEnv({ ADMIN_EMAILS: '' }, async () => {
      setRequestContext();
      expect(textOf(await LoginPage({ searchParams: Promise.resolve({}) }))).toContain('ADMIN_EMAILS');
    });
  });
});

// ── Non-request helpers used above ──────────────────────────────────────────

it('keeps the request harness honest about draft mode', () => {
  setRequestContext({ draft: true });
  expect(draftModeEnabled()).toBe(true);
  setRequestContext();
  expect(draftModeEnabled()).toBe(false);
  expect(new NextRequest(`${SITE}/x`).nextUrl.pathname).toBe('/x');
});
