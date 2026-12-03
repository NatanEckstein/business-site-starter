import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { callRoute, cookieWrites, setRequestContext } from './helpers/route-harness';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { sessions } from '@core/db/schema/admin';
import { env, resetEnvCache } from '@core/env';
import { sessionCookieName } from '@core/auth/policy';
import { getSession } from '@core/auth/session';
import { hashPassword, sha256 } from '@core/security/crypto';

import * as passwordRoute from '../src/app/api/auth/password/route';
import * as logoutRoute from '../src/app/api/auth/logout/route';
import * as systemRoute from '../src/app/api/admin/v1/system/route';
import proxy from '../src/proxy';

/**
 * SIGNING IN, SIGNING OUT, AND WHAT A BROWSER CAN STILL REACH AFTERWARDS.
 *
 * Regressions for the preview sign-in that did nothing, the sign-out that did
 * nothing, and the admin that Back brought back — and for the reason Back
 * could bring it back with fresh data: admin screens that trusted their layout
 * to check the session, which Next does not run on a client-side navigation.
 */

/**
 * The admin database, with a switch that makes writes to it fail — the way a
 * database that has gone away fails — so the routes' answer to an outage can
 * be tested without one.
 */
const outage = vi.hoisted(() => ({ insert: false, update: false }));
vi.mock('@core/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('@core/db/client')>();
  return {
    ...real,
    adminDb: () => {
      const db = real.adminDb();
      return new Proxy(db, {
        get(target, prop, receiver) {
          if ((prop === 'insert' && outage.insert) || (prop === 'update' && outage.update)) {
            return () => { throw Object.assign(new Error('Failed query: insert into "sessions" params: owner@example.com,secret-value'), { name: 'DrizzleQueryError', cause: Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' }) }); };
          }
          return Reflect.get(target, prop, receiver) as unknown;
        },
      });
    },
  };
});

const SITE = 'https://test.example.com';
/** A Vercel preview is reached at its own address, never at SITE_URL. */
const PREVIEW = 'https://site-git-feature-team.vercel.app';
const PASSWORD = 'correct horse battery staple';

const previousHash = process.env.ADMIN_PASSWORD_HASH;
const previousRateLimit = process.env.DISABLE_RATE_LIMIT;

beforeAll(async () => {
  process.env.ADMIN_PASSWORD_HASH = hashPassword(PASSWORD);
  // Each test signs in; the limiter has its own tests.
  process.env.DISABLE_RATE_LIMIT = 'true';
  resetEnvCache();
  await ensureSchemas();
  return () => {
    if (previousHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = previousHash;
    process.env.DISABLE_RATE_LIMIT = previousRateLimit;
    resetEnvCache();
  };
});

afterEach(() => {
  outage.insert = false;
  outage.update = false;
  vi.restoreAllMocks();
});

interface FormCall {
  fields?: Record<string, string>;
  /** The address the browser is at. Defaults to the preview, not SITE_URL. */
  origin?: string;
  sentFrom?: string | null;
  cookies?: Record<string, string>;
}

/** A form post exactly as a browser sends one: urlencoded, with Host and Origin. */
async function postForm(handler: (req: NextRequest) => Promise<Response>, route: string, call: FormCall = {}) {
  const origin = call.origin ?? PREVIEW;
  const headers: Record<string, string> = {
    host: new URL(origin).host,
    'content-type': 'application/x-www-form-urlencoded',
    ...(call.sentFrom === null ? {} : { origin: call.sentFrom ?? origin }),
  };
  const cookieHeader = Object.entries(call.cookies ?? {}).map(([k, v]) => `${k}=${v}`).join('; ');
  if (cookieHeader) headers.cookie = cookieHeader;
  setRequestContext({ headers, cookies: call.cookies });
  const response = await handler(new NextRequest(`${origin}${route}`, {
    method: 'POST', headers, body: new URLSearchParams(call.fields ?? {}).toString(),
  }));
  return { status: response.status, location: response.headers.get('location'), response };
}

const signIn = (fields: Record<string, string>, call: Omit<FormCall, 'fields'> = {}) =>
  postForm(passwordRoute.POST as never, '/api/auth/password', { ...call, fields });

const signOut = (call: Omit<FormCall, 'fields'> = {}) => postForm(logoutRoute.POST as never, '/api/auth/logout', call);

/** The cookie the last sign-in wrote, as the browser would now send it. */
function issuedCookie(): Record<string, string> {
  const written = cookieWrites.filter((write) => write.name === sessionCookieName()).at(-1)!;
  return { [written.name]: written.value };
}

// ── Signing in ──────────────────────────────────────────────────────────────

describe('signing in with a password', () => {
  it('answers with a path, so a preview reached at its own address stays on it', async () => {
    cookieWrites.length = 0;
    const result = await signIn({ email: 'owner@example.com', password: PASSWORD });
    expect(result.status).toBe(303);
    // Not `${SITE}/admin`: the CSP's form-action 'self' refuses a form whose
    // redirect leaves the origin, and the cookie was set for this host only.
    expect(result.location).toBe('/admin');
    expect(new URL(result.location!, PREVIEW).origin).toBe(PREVIEW);
    expect(env.SITE_URL).toBe(SITE);
    expect(cookieWrites.at(-1)).toMatchObject({ name: sessionCookieName(), options: { httpOnly: true, path: '/', sameSite: 'lax' } });
  });

  it('creates a session that the next request is signed in with', async () => {
    cookieWrites.length = 0;
    await signIn({ email: 'owner@example.com', password: PASSWORD });
    setRequestContext({ cookies: issuedCookie() });
    expect((await getSession())?.adminEmail).toBe('owner@example.com');
  });

  it('goes back to the admin screen the sign-in was asked for, and only inside the admin', async () => {
    const cases: Array<[string, string]> = [
      ['/admin/inbox?status=new', '/admin/inbox?status=new'],
      ['//evil.test/admin', '/admin'],
      ['/admin/../contact', '/admin'],
      ['/admin/.././/evil.test', '/admin'],
      ['https://evil.test/admin', '/admin'],
      ['/administrator', '/admin'],
    ];
    for (const [asked, expected] of cases) {
      const result = await signIn({ email: 'owner@example.com', password: PASSWORD, redirectTo: asked });
      expect(result.location, asked).toBe(expected);
    }
  });

  it('answers a wrong password with the login screen and its reason, keeping the destination', async () => {
    cookieWrites.length = 0;
    const result = await signIn({ email: 'owner@example.com', password: 'wrong', redirectTo: '/admin/seo' });
    expect(result.status).toBe(303);
    expect(result.location).toBe('/admin/login?error=bad_credentials&redirectTo=%2Fadmin%2Fseo');
    expect(cookieWrites.filter((write) => write.value)).toHaveLength(0);
  });

  it('answers an address that is not an admin exactly like a wrong password', async () => {
    const result = await signIn({ email: 'stranger@example.com', password: PASSWORD });
    expect(result.location).toBe('/admin/login?error=bad_credentials');
  });

  it('answers a form sent from another site with a page, not JSON, and signs nobody in', async () => {
    cookieWrites.length = 0;
    const result = await signIn({ email: 'owner@example.com', password: PASSWORD }, { sentFrom: 'https://evil.test' });
    expect(result.status).toBe(303);
    expect(result.location).toBe('/admin/login?error=cross_origin');
    expect(cookieWrites).toHaveLength(0);
  });

  it('answers a server failure with a page that says so, and logs no value', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    outage.insert = true;
    const result = await signIn({ email: 'owner@example.com', password: PASSWORD });
    expect(result.status).toBe(303);
    expect(result.location).toBe('/admin/login?error=server_error');
    const output = JSON.stringify(logged.mock.calls);
    expect(output).toContain('DrizzleQueryError');
    expect(output).toContain('ECONNREFUSED');
    for (const secret of ['owner@example.com', 'secret-value', PASSWORD, 'Failed query']) {
      expect(output).not.toContain(secret);
    }
  });

  it('still refuses outright in production, answered like a wrong password', async () => {
    process.env.APP_ENV = 'production';
    process.env.SESSION_SECRET = 'a-production-secret-that-is-long-enough-1234567'; // secret-scan: allow — fake value for tests
    resetEnvCache();
    try {
      cookieWrites.length = 0;
      const result = await signIn({ email: 'owner@example.com', password: PASSWORD });
      expect(result.location).toBe('/admin/login?error=bad_credentials');
      expect(cookieWrites).toHaveLength(0);
    } finally {
      process.env.APP_ENV = 'development';
      process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough-123456'; // secret-scan: allow — fake value for tests
      resetEnvCache();
    }
  });
});

// ── Signing out ─────────────────────────────────────────────────────────────

describe('signing out', () => {
  async function signedIn(): Promise<Record<string, string>> {
    cookieWrites.length = 0;
    await signIn({ email: 'owner@example.com', password: PASSWORD });
    return issuedCookie();
  }

  async function sessionRow(cookie: Record<string, string>) {
    const [row] = await adminDb().select().from(sessions).where(eq(sessions.id, sha256(Object.values(cookie)[0]!)));
    return row;
  }

  it('revokes the session, deletes the cookie the way it was set, and lands on the login screen', async () => {
    const cookie = await signedIn();
    cookieWrites.length = 0;
    const result = await signOut({ cookies: cookie });
    expect(result.status).toBe(303);
    expect(result.location).toBe('/admin/login?signed_out=1');
    expect(result.response.headers.get('cache-control')).toBe('no-store');
    expect(cookieWrites.at(-1)).toMatchObject({ name: sessionCookieName(), value: '', options: { path: '/', maxAge: 0, httpOnly: true } });
    expect((await sessionRow(cookie))?.revokedAt).toBeInstanceOf(Date);
  });

  it('leaves the old cookie worth nothing: no session, no API, wherever it was copied', async () => {
    const cookie = await signedIn();
    await signOut({ cookies: cookie });
    setRequestContext({ cookies: cookie });
    expect(await getSession()).toBeNull();
    const api = await callRoute(systemRoute.GET as never, `${PREVIEW}/api/admin/v1/system`, {}, { cookies: cookie, origin: PREVIEW });
    expect(api.status).toBe(401);
  });

  it('does not sign anyone out for a page on another site', async () => {
    const cookie = await signedIn();
    const result = await signOut({ cookies: cookie, sentFrom: 'https://evil.test' });
    expect(result.location).toBe('/admin/login?error=cross_origin');
    expect((await sessionRow(cookie))?.revokedAt).toBeNull();
  });

  it('still removes the cookie when the database cannot revoke, and says the sign-out is incomplete', async () => {
    const cookie = await signedIn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    cookieWrites.length = 0;
    outage.update = true;
    const result = await signOut({ cookies: cookie });
    expect(result.location).toBe('/admin/login?error=signout_incomplete');
    expect(cookieWrites.at(-1)).toMatchObject({ name: sessionCookieName(), value: '', options: { maxAge: 0 } });
  });

  it('answers a browser that was not signed in with the same confirmation', async () => {
    const result = await signOut();
    expect(result.location).toBe('/admin/login?signed_out=1');
  });
});

// ── Every admin screen checks for itself ────────────────────────────────────

function adminPages(dir = path.join(process.cwd(), 'src/app/admin')): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...adminPages(full));
    else if (name === 'page.tsx' && !full.includes(`${path.sep}login${path.sep}`)) out.push(full);
  }
  return out;
}

describe('an admin screen without a session', () => {
  const pages = adminPages();

  it('finds the screens to check', () => {
    // Every screen of the template's admin; a new one is picked up by itself.
    const found = pages.map((file) => path.relative(path.join(process.cwd(), 'src/app/admin'), file).split(path.sep).join('/'));
    expect(found).toEqual(expect.arrayContaining([
      'menu/page.tsx',
      '(panel)/page.tsx',
      '(panel)/inbox/page.tsx',
      '(panel)/inbox/[id]/page.tsx',
      '(panel)/content/[type]/page.tsx',
      '(panel)/content/[type]/new/page.tsx',
      '(panel)/content/[type]/[id]/page.tsx',
      '(panel)/media/page.tsx',
      '(panel)/seo/page.tsx',
      '(panel)/settings/page.tsx',
      '(panel)/setup/page.tsx',
      '(panel)/export/page.tsx',
      '(panel)/system/page.tsx',
    ]));
  });

  /**
   * Called the way a client-side navigation calls it: the page alone, with no
   * layout around it. That is what a request with `RSC: 1` and a
   * `Next-Router-State-Tree` naming the panel layout gets rendered — and before
   * this, the inbox, settings and system screens rendered in full for one.
   */
  it.each(pages.map((file) => [path.relative(process.cwd(), file), file]))(
    '%s refuses to render on its own',
    async (_name, file) => {
      const page = (await import(file)) as { default: (props: unknown) => Promise<unknown> };
      const props = {
        params: Promise.resolve({ type: 'page', id: 'missing' }),
        searchParams: Promise.resolve({}),
      };
      for (const cookies of [{}, { [sessionCookieName()]: 'revoked-or-made-up' }]) {
        setRequestContext({ cookies, headers: { 'x-pathname': '/admin/inbox' } });
        await expect(page.default(props)).rejects.toMatchObject({
          digest: expect.stringMatching(/^NEXT_REDIRECT;[a-z]+;\/admin\/login\?redirectTo=/),
        });
      }
    },
  );

  it('sends the person back to the screen they asked for after signing in', async () => {
    const page = (await import('../src/app/admin/(panel)/inbox/page')) as { default: (props: unknown) => Promise<unknown> };
    setRequestContext({ headers: { 'x-pathname': '/admin/inbox' } });
    await expect(page.default({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining('/admin/login?redirectTo=%2Fadmin%2Finbox'),
    });
  });
});

// ── The proxy ───────────────────────────────────────────────────────────────

describe('the proxy in front of the admin', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it('keeps a stored redirect on the address the visitor used, and ignores one that would leave it', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ rules: [
      { from: '/old', to: '/new', status: 308 },
      // A row written before the rule refused it: a path until its dot
      // segments are resolved, then `//evil.test`.
      { from: '/promo', to: '/.//evil.test/phish', status: 308 },
    ] }))) as typeof fetch;
    const response = await proxy(new NextRequest(`${PREVIEW}/old`));
    expect(response.status).toBe(308);
    // Next turns a redirect to the request's own origin into a path.
    expect(new URL(response.headers.get('location')!).origin).toBe(PREVIEW);

    const promo = await proxy(new NextRequest(`${PREVIEW}/promo`));
    expect(promo.headers.get('location')).toBeNull();
    expect(promo.headers.get('x-middleware-next')).toBe('1');
  });

  it('sends a visitor with no session cookie to the login screen before any admin page renders', async () => {
    for (const [asked, back] of [['/admin/inbox?status=new', '%2Fadmin%2Finbox%3Fstatus%3Dnew'], ['/admin', null]] as const) {
      const response = await proxy(new NextRequest(`${PREVIEW}${asked}`, { headers: { rsc: '1' } }));
      expect(response.status, asked).toBe(307);
      const location = new URL(response.headers.get('location')!);
      expect(location.origin).toBe(PREVIEW);
      expect(location.pathname).toBe('/admin/login');
      expect(location.search).toBe(back ? `?redirectTo=${back}` : '');
      expect(response.headers.get('cache-control')).toBe('no-store, private');
    }
  });

  it('lets the login screen, a page that merely starts with "admin", and a cookie-holder through', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ rules: [] }))) as typeof fetch;
    const open = [
      new NextRequest(`${PREVIEW}/admin/login`),
      new NextRequest(`${PREVIEW}/admin-tips`),
      new NextRequest(`${PREVIEW}/admin/inbox`, { headers: { cookie: '__Host-admin_session=x' } }),
      new NextRequest(`${PREVIEW}/admin/inbox`, { headers: { cookie: 'admin_session=x' } }),
    ];
    for (const request of open) {
      const response = await proxy(request);
      expect(response.headers.get('location'), request.url).toBeNull();
      expect(response.headers.get('x-middleware-next'), request.url).toBe('1');
    }
  });
});
