import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callRoute, setRequestContext } from './helpers/route-harness';
import { and, eq, gt } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { sessions } from '@core/db/schema/admin';
import { env, resetEnvCache } from '@core/env';
import { beginGoogleAuth, authStateCookieName } from '@core/auth/google';
import { sessionCookieName } from '@core/auth/policy';
import { sha256 } from '@core/security/crypto';

import * as startRoute from '../src/app/api/auth/google/start/route';
import * as callbackRoute from '../src/app/api/auth/google/callback/route';
import LoginPage from '../src/app/admin/login/page';

/**
 * A journey that only makes sense end to end: signing in with Google, driven
 * through the route handlers with a real request, a faked request context and
 * a stubbed Google.
 */

const BASE = 'https://test.example.com';

const previousEnv = { ...process.env };
const realFetch = globalThis.fetch;

beforeAll(async () => {
  process.env.GOOGLE_CLIENT_ID = 'client-id.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
  resetEnvCache();
  await ensureSchemas();
});

afterAll(() => {
  Object.assign(process.env, previousEnv);
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  resetEnvCache();
  globalThis.fetch = realFetch;
});

function idToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256' })}.${encode(claims)}.signature`;
}

/** Google's token endpoint, answering with the id_token the test chose. */
function googleAnswers(claims: Record<string, unknown>): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('https://oauth2.googleapis.com/token')) throw new Error(`unexpected fetch: ${url}`);
    return new Response(JSON.stringify({ id_token: idToken(claims) }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

async function startSignIn(): Promise<{ state: string; nonce: string }> {
  const { url, state } = await beginGoogleAuth('/admin');
  return { state, nonce: new URL(url).searchParams.get('nonce')! };
}

function verifiedClaims(nonce: string, email: string, extra: Record<string, unknown> = {}) {
  return { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, nonce, email, email_verified: true, name: 'Owner', ...extra };
}

async function sessionsFor(email: string, since: Date): Promise<number> {
  const rows = await adminDb().select({ id: sessions.id }).from(sessions)
    .where(and(eq(sessions.adminEmail, email), gt(sessions.createdAt, since)));
  return rows.length;
}

describe('signing in with Google', () => {
  it('hands the browser a state cookie when the sign-in starts', async () => {
    const result = await callRoute(startRoute.GET, `${BASE}/api/auth/google/start`, {}, {});
    expect(result.status).toBe(307);
    expect(result.headers.location).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(result.headers['set-cookie']).toContain(`${authStateCookieName()}=`);
    expect(result.headers['set-cookie']).toMatch(/httponly/i);
    expect(result.headers['set-cookie']).toContain('Path=/api/auth/google');
  });

  /**
   * Google returns the browser to the configured callback only. Started on a
   * preview's deployment URL, the state cookie stayed on that host and every
   * callback was refused as one that did not start in this browser.
   */
  it('moves a sign-in started at another address to the callback\'s host first', async () => {
    const result = await callRoute(startRoute.GET, 'https://site-abc123.vercel.app/api/auth/google/start?redirectTo=%2Fadmin%2Fseo', {}, {});
    expect(result.status).toBe(307);
    const there = new URL(result.headers.location!);
    expect(there.origin).toBe(BASE);
    expect(there.pathname).toBe('/api/auth/google/start');
    expect(there.searchParams.get('redirectTo')).toBe('/admin/seo');
    expect(there.searchParams.get('hop')).toBe('1');
    expect(result.headers['set-cookie']).toBeUndefined();
  });

  it('moves at most once, so a proxy that rewrites Host cannot make it loop', async () => {
    const result = await callRoute(startRoute.GET, 'http://localhost:3000/api/auth/google/start?hop=1', {}, {});
    expect(result.headers.location).toMatch(/^https:\/\/accounts\.google\.com\//);
  });

  it('keeps only an admin destination when it moves', async () => {
    const result = await callRoute(startRoute.GET, 'https://other.example/api/auth/google/start?redirectTo=%2F%2Fevil.test', {}, {});
    expect(new URL(result.headers.location!).searchParams.get('redirectTo')).toBe('/admin');
  });

  it('refuses a callback that did not start in this browser, and burns the state', async () => {
    const since = new Date(Date.now() - 1000);
    const { state, nonce } = await startSignIn();
    googleAnswers(verifiedClaims(nonce, 'owner@example.com'));

    const foreign = await callRoute(
      callbackRoute.GET,
      `${BASE}/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`,
      {},
      { cookies: {} },
    );
    expect(foreign.status).toBe(307);
    expect(foreign.headers.location).toContain('/admin/login?error=failed');
    expect(await sessionsFor('owner@example.com', since)).toBe(0);

    // The same state, now with the cookie, is already spent.
    const replay = await callRoute(
      callbackRoute.GET,
      `${BASE}/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`,
      {},
      { cookies: { [authStateCookieName()]: state } },
    );
    expect(replay.headers.location).toContain('/admin/login?error=failed');
    expect(await sessionsFor('owner@example.com', since)).toBe(0);
  });

  it('refuses an address Google has not verified, even when it is on the allow-list', async () => {
    const since = new Date(Date.now() - 1000);
    for (const email_verified of [undefined, false, 'true']) {
      const { state, nonce } = await startSignIn();
      const claims = verifiedClaims(nonce, 'owner@example.com');
      delete (claims as { email_verified?: unknown }).email_verified;
      googleAnswers({ ...claims, ...(email_verified === undefined ? {} : { email_verified }) });
      const result = await callRoute(
        callbackRoute.GET,
        `${BASE}/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`,
        {},
        { cookies: { [authStateCookieName()]: state } },
      );
      expect(result.headers.location, `email_verified=${String(email_verified)}`).toContain('error=failed');
    }
    expect(await sessionsFor('owner@example.com', since)).toBe(0);
  });

  it('refuses a verified account that is not on the allow-list', async () => {
    const since = new Date(Date.now() - 1000);
    const { state, nonce } = await startSignIn();
    googleAnswers(verifiedClaims(nonce, 'stranger@example.com'));
    const result = await callRoute(
      callbackRoute.GET,
      `${BASE}/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`,
      {},
      { cookies: { [authStateCookieName()]: state } },
    );
    expect(result.headers.location).toContain('error=not_allowed');
    expect(await sessionsFor('stranger@example.com', since)).toBe(0);
  });

  it('signs in a verified, allow-listed account that started here, and clears the state cookie', async () => {
    const since = new Date(Date.now() - 1000);
    const { state, nonce } = await startSignIn();
    googleAnswers(verifiedClaims(nonce, 'Owner@Example.com'));
    const result = await callRoute(
      callbackRoute.GET,
      `${BASE}/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`,
      {},
      { cookies: { [authStateCookieName()]: state } },
    );
    expect(result.status).toBe(307);
    // A path, so the browser lands on the host that holds the new session cookie.
    expect(result.headers.location).toBe('/admin');
    expect(result.headers['set-cookie']).toMatch(new RegExp(`${authStateCookieName()}=;`));
    expect(await sessionsFor('owner@example.com', since)).toBe(1);
  });

  it('rejects a token minted for another client or another sign-in', async () => {
    const since = new Date(Date.now() - 1000);
    for (const bad of [{ aud: 'someone-else' }, { nonce: 'stale' }, { iss: 'https://evil.example' }]) {
      const { state, nonce } = await startSignIn();
      googleAnswers(verifiedClaims(nonce, 'second@example.com', bad));
      const result = await callRoute(
        callbackRoute.GET,
        `${BASE}/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`,
        {},
        { cookies: { [authStateCookieName()]: state } },
      );
      expect(result.headers.location, JSON.stringify(bad)).toContain('error=failed');
    }
    expect(await sessionsFor('second@example.com', since)).toBe(0);
  });
});

describe('the login page and a session that lost its access', () => {
  async function sessionCookieFor(email: string): Promise<string> {
    const secret = `session-${Math.random().toString(36).slice(2)}`;
    const now = new Date();
    await adminDb().insert(sessions).values({
      id: sha256(secret), adminEmail: email, authMethod: 'google', createdAt: now, lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 3_600_000), reauthAt: now, ipHash: null, userAgent: 'test', revokedAt: null,
    });
    return secret;
  }

  /** Every string inside a React element tree, without following React's own back-references. */
  function textOf(node: unknown): string {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join(' ');
    if (typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: unknown } }).props.children);
    return '';
  }

  it('shows the form, with the reason, instead of bouncing to the panel and back', async () => {
    setRequestContext({ cookies: { [sessionCookieName()]: await sessionCookieFor('removed@example.com') } });
    // `redirect()` throws; a page that renders resolves to an element.
    const element = await LoginPage({ searchParams: Promise.resolve({}) });
    expect(textOf(element)).toContain('אינו מורשה');
  });

  it('still sends a signed-in admin straight to the panel', async () => {
    setRequestContext({ cookies: { [sessionCookieName()]: await sessionCookieFor('owner@example.com') } });
    await expect(LoginPage({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
  });
});
