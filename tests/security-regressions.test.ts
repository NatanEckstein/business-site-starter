import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { callRoute, setRequestContext } from './helpers/route-harness';
import { NextRequest } from 'next/server';
import { eq, and } from 'drizzle-orm';
import { adminDb, ensureSchemas, isWriteStatement, isReadOnlyViolation, publicRead } from '@core/db/client';
import { securityEventCounts, sessions, submissions } from '@core/db/schema/admin';
import { resetEnvCache } from '@core/env';
import { hashPassword, sha256, signFor } from '@core/security/crypto';
import { issueCsrfToken, verifyCsrfToken } from '@core/security/csrf';
import { sessionCookieName } from '@core/auth/policy';
import { blockedFor, rateLimit } from '@core/security/rate-limit';
import { issueFormToken, submitForm, TOKEN_SPAM_SCORE, verifyFormToken } from '@core/forms/service';
import { FORM_POST_FIELDS } from '@core/forms/fields';
import { checkUpload, svgIsSafe } from '@core/media/upload-guard';
import { privateStorageAvailable } from '@core/media/storage';
import { routeTemplate } from '@core/api/handler';
import { SYSTEM_ACTOR, createEntry, getEntry, listVersions, updateEntry } from '@core/content/entries';
import { isReservedPath, validateRegistry } from '@core/content/registry';
import { contentTypes } from '@site/content-types';
import { contrastRatio } from '@core/a11y/color';
import { theme } from '@site/theme/tokens';

import * as passwordRoute from '../src/app/api/auth/password/route';
import * as formRoute from '../src/app/api/forms/[key]/route';
import * as contentRoute from '../src/app/api/admin/v1/content/[...segments]/route';
import proxy, { config as proxyConfig } from '../src/proxy';

/**
 * SECURITY REGRESSIONS.
 *
 * One test per fix adopted from the engine this template shares its history
 * with. Each one tries the attack the fix closes, so the fix cannot quietly
 * come undone in a project built from this template.
 */

const BASE = 'https://test.example.com';
let ipCounter = 0;
/** A fresh network per call (addresses are counted per /24). */
const nextIp = () => { const n = ipCounter++; return `198.${18 + (Math.floor(n / 250) % 2)}.${n % 250}.9`; };

beforeAll(async () => {
  await ensureSchemas();
});

async function asAdmin(email = 'owner@example.com'): Promise<{ cookies: Record<string, string>; headers: Record<string, string>; sessionId: string }> {
  const secret = `session-secret-${Math.random().toString(36).slice(2)}`;
  const id = sha256(secret);
  const now = new Date();
  await adminDb().insert(sessions).values({
    id, adminEmail: email, authMethod: 'google', createdAt: now, lastSeenAt: now,
    expiresAt: new Date(now.getTime() + 3_600_000), reauthAt: now, ipHash: null, userAgent: 'test', revokedAt: null,
  });
  return { cookies: { [sessionCookieName()]: secret }, headers: { 'x-csrf-token': issueCsrfToken(id) }, sessionId: id };
}

// ── 1. Rate limiting holds under a parallel burst ──────────────────────────

describe('rate limiting is decided in one statement', () => {
  it('lets exactly the limit through when a burst hits a new key in parallel', async () => {
    const key = `burst:${Math.random()}`;
    const results = await Promise.all(Array.from({ length: 40 }, () => rateLimit({ key, limit: 5, windowMs: 60_000 })));
    expect(results.filter((result) => result.ok)).toHaveLength(5);
  });

  it('sets a lockout once: requests racing past the limit do not extend it', async () => {
    const key = `lock:${Math.random()}`;
    for (let i = 0; i < 3; i += 1) await rateLimit({ key, limit: 2, windowMs: 60_000, blockMs: 60_000 });
    const first = await blockedFor(key);
    expect(first).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const again = await rateLimit({ key, limit: 2, windowMs: 60_000, blockMs: 60_000 });
    expect(again.ok).toBe(false);
    expect(await blockedFor(key)).toBeLessThanOrEqual(first);
  });

  it('reads a lockout without counting a request against it', async () => {
    const key = `quiet:${Math.random()}`;
    for (let i = 0; i < 10; i += 1) expect(await blockedFor(key)).toBe(0);
    expect((await rateLimit({ key, limit: 1, windowMs: 60_000 })).ok).toBe(true);
  });
});

// ── 2. Password guesses are limited for the whole site ─────────────────────

describe('password sign-in: guesses are counted site-wide', () => {
  const PASSWORD = 'correct horse battery staple'; // secret-scan: allow — fake value for tests

  beforeAll(() => {
    process.env.ADMIN_PASSWORD_HASH = hashPassword(PASSWORD);
    resetEnvCache();
  });
  afterAll(() => {
    delete process.env.ADMIN_PASSWORD_HASH;
    resetEnvCache();
  });

  async function signIn(email: string, password: string): Promise<{ status: number; location: string }> {
    const headers: Record<string, string> = {
      host: 'test.example.com', origin: BASE, 'x-forwarded-for': nextIp(),
      'content-type': 'application/x-www-form-urlencoded',
    };
    setRequestContext({ headers });
    const request = new NextRequest(`${BASE}/api/auth/password`, {
      method: 'POST', headers, body: new URLSearchParams({ email, password }).toString(),
    });
    const response = await passwordRoute.POST(request as never);
    return { status: response.status, location: response.headers.get('location') ?? '' };
  }

  it('locks password sign-in once 30 wrong passwords from 30 networks are used up – even for the right one', async () => {
    // A wrong address is not a guess at the password, so it does not count.
    for (let i = 0; i < 5; i += 1) expect((await signIn('stranger@example.com', 'x')).location).toContain('bad_credentials');
    // Thirty guesses an hour are allowed; the thirty-first wrong one locks.
    for (let i = 0; i < 31; i += 1) expect((await signIn('owner@example.com', `wrong-${i}`)).location).toContain('bad_credentials');
    const locked = await signIn('owner@example.com', PASSWORD);
    expect(locked.status).toBe(303);
    expect(locked.location).toContain('rate_limited');
    expect(locked.location).not.toMatch(/^\/admin(?:$|\?|\/(?!login))/);
  }, 30_000);
});

// ── 3. Public forms: tokens and two limits ─────────────────────────────────

describe('public form spam scoring and limits', () => {
  const values = (name: string) => ({ name, phone: '050-1234567', email: 'v@example.com', topic: 'quote', message: 'שלום' });
  const meta = (formToken?: string) => ({ consentRequired: true, formToken });
  const stored = async (name: string) => (await adminDb().select().from(submissions).where(eq(submissions.displayName, name)))[0];

  it('quarantines a submission without a token, with a forged one, or one signed the old way', async () => {
    const ts = (Date.now() - 10_000).toString(36);
    const { createHmac } = await import('node:crypto');
    const rawSecretToken = `${ts}.${createHmac('sha256', process.env.SESSION_SECRET!).update(`form:contact:${ts}`).digest('base64url')}`;
    for (const [name, token] of [['בלי אסימון', undefined], ['אסימון מזויף', `${ts}.forged`], ['חתימה ישנה', rawSecretToken]] as const) {
      const result = await submitForm('contact', values(name), meta(token), { ipHash: null });
      // Answered like a good one: telling a script it was caught only helps it.
      expect(result.ok).toBe(true);
      const row = await stored(name);
      expect(row?.status).toBe('spam');
      expect(row?.spamScore).toBeGreaterThanOrEqual(100);
    }
  });

  it('only adds to the score for a hurried or stale token from a real page', async () => {
    expect(TOKEN_SPAM_SCORE['too-fast']).toBeLessThan(100);
    expect(TOKEN_SPAM_SCORE.expired).toBeLessThan(100);
    expect(verifyFormToken(issueFormToken('contact'), 'contact', 3).reason).toBe('too-fast');
    expect(verifyFormToken(issueFormToken('contact', Date.now() - 7 * 3_600_000), 'contact', 3).reason).toBe('expired');
    expect(verifyFormToken(issueFormToken('contact', Date.now() - 10_000), 'contact', 3).ok).toBe(true);
    // A token for one form is not a token for another.
    expect(verifyFormToken(issueFormToken('other', Date.now() - 10_000), 'contact', 3).reason).toBe('bad-signature');
  });

  async function postJson(body: unknown, ip: string): Promise<Response> {
    const headers = { host: 'test.example.com', origin: BASE, 'x-forwarded-for': ip, 'content-type': 'application/json', accept: 'application/json' };
    setRequestContext({ headers });
    const request = new NextRequest(`${BASE}/api/forms/contact`, { method: 'POST', headers, body: JSON.stringify(body) });
    return formRoute.POST(request as never, { params: Promise.resolve({ key: 'contact' }) } as never);
  }

  it('never counts a visitor fixing a field against the enquiry limit', async () => {
    const ip = nextIp();
    // Ten invalid attempts (no phone) – a visitor struggling with the form.
    for (let i = 0; i < 10; i += 1) {
      const response = await postJson({ values: { name: `תיקון ${i}` }, meta: meta(issueFormToken('contact', Date.now() - 10_000)) }, ip);
      expect(response.status).toBe(422);
    }
    const valid = await postJson({ values: values('אחרי תיקון'), meta: meta(issueFormToken('contact', Date.now() - 10_000)) }, ip);
    expect(valid.status).toBe(200);
    expect(await stored('אחרי תיקון')).toBeTruthy();
  });

  it('stops a sixth valid enquiry from one network, storing nothing', async () => {
    const ip = nextIp();
    for (let i = 0; i < 5; i += 1) {
      expect((await postJson({ values: values(`פנייה ${ip} ${i}`), meta: meta(issueFormToken('contact', Date.now() - 10_000)) }, ip)).status).toBe(200);
    }
    const sixth = await postJson({ values: values(`פנייה ${ip} שישית`), meta: meta(issueFormToken('contact', Date.now() - 10_000)) }, ip);
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get('retry-after')).toBeTruthy();
    expect(await stored(`פנייה ${ip} שישית`)).toBeUndefined();
  });

  it('caps every post from one network before reading it', async () => {
    const ip = nextIp();
    const answers: number[] = [];
    for (let i = 0; i < 31; i += 1) answers.push((await postJson({ values: {} }, ip)).status);
    expect(answers.slice(0, 30).every((status) => status !== 429)).toBe(true);
    expect(answers[30]).toBe(429);
  });

  it('never sends a browser back to an API address, however it is spelled', async () => {
    for (const back of ['/%61pi/admin/v1/export/content', '/./api/health', '/x/../api/health', '/API/health']) {
      const headers: Record<string, string> = {
        host: 'test.example.com', origin: BASE, 'x-forwarded-for': nextIp(),
        'content-type': 'application/x-www-form-urlencoded', accept: 'text/html',
      };
      setRequestContext({ headers });
      const body = new URLSearchParams([
        ['name', 'דרך'], [FORM_POST_FIELDS.token, issueFormToken('contact', Date.now() - 10_000)],
        [FORM_POST_FIELDS.returnTo, back], [FORM_POST_FIELDS.honeypot, ''],
      ]);
      const request = new NextRequest(`${BASE}/api/forms/contact`, { method: 'POST', headers, body: body.toString() });
      const response = await formRoute.POST(request as never, { params: Promise.resolve({ key: 'contact' }) } as never);
      expect(response.status).toBe(303);
      const location = decodeURIComponent(response.headers.get('location') ?? '');
      expect(location.toLowerCase()).not.toMatch(/(^|\/)api(\/|#|$)/);
    }
  });
});

// ── 4. The proxy covers every page and its own answers ─────────────────────

describe('proxy', () => {
  const matcher = new RegExp(`^${proxyConfig.matcher[0]}$`);

  it('runs for paths that once slipped past a prefix exclusion', () => {
    for (const pathname of ['/fonts/anything', '/fontsX', '/faviconXico', '/favicon.ico', '/', '/admin', '/_next/staticX']) {
      expect(matcher.test(pathname), pathname).toBe(true);
    }
    for (const pathname of ['/_next/static/chunks/app.js', '/_next/image']) expect(matcher.test(pathname), pathname).toBe(false);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('puts the security headers on a redirect it answers itself', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rules: [{ from: '/old-page', to: '/new-page', status: 308 }] }), { status: 200 })));
    const response = await proxy(new NextRequest(`${BASE}/old-page`));
    expect(response.status).toBe(308);
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('serves pages when the redirect lookup never answers, with one lookup for a burst', async () => {
    // A host at SITE_URL that accepts the connection and never replies held
    // every page open: the lookup had no ceiling. A fresh module, so no rules
    // cached by the tests above stand in for the lookup.
    vi.resetModules();
    const { default: freshProxy } = await import('../src/proxy');
    const lookups = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    }));
    vi.stubGlobal('fetch', lookups);
    const started = Date.now();
    const responses = await Promise.all(['/a', '/b', '/c'].map((path) => freshProxy(new NextRequest(`${BASE}${path}`))));
    expect(Date.now() - started).toBeLessThan(6_000);
    for (const response of responses) expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(lookups).toHaveBeenCalledTimes(1);
  }, 15_000);

  it('puts them on the sign-in redirect for an admin screen too', async () => {
    const response = await proxy(new NextRequest(`${BASE}/admin/inbox`));
    expect(response.status).toBe(307);
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
});

// ── 5. Uploads: SVG judged as XML; private files never public ──────────────

describe('SVG uploads are held to an allow-list', () => {
  const svg = (inner: string, attrs = '') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"${attrs}>${inner}</svg>`);

  it('refuses scripts a regular expression would not see', () => {
    const attacks = [
      '<svg xmlns="http://www.w3.org/2000/svg"><s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink"><a x:href="&#106;avascript:alert(1)"><rect width="5" height="5"/></a></svg>',
      '<!DOCTYPE svg [<!ENTITY e "x">]><svg xmlns="http://www.w3.org/2000/svg">&e;</svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.test/x.css);</style></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.test/track.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" ONLOAD="alert(1)"></svg>',
    ];
    for (const attack of attacks) {
      expect(svgIsSafe(Buffer.from(attack)), attack).toBe(false);
      expect(checkUpload(Buffer.from(attack), 'image/svg+xml').ok, attack).toBe(false);
    }
  });

  it('accepts a plain drawing, including an editor\'s metadata', () => {
    expect(svgIsSafe(svg('<circle cx="5" cy="5" r="4" fill="#123456"/>'))).toBe(true);
    const inkscape = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 10 10" inkscape:version="1.3"><path d="M0 0L10 10"/></svg>';
    expect(svgIsSafe(Buffer.from(inkscape))).toBe(true);
  });
});

describe('private uploads', () => {
  const S3 = { S3_ENDPOINT: 'https://storage.example.com', S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'key', S3_PUBLIC_BUCKET: 'site-media' };
  afterEach(() => {
    for (const name of [...Object.keys(S3), 'S3_PRIVATE_BUCKET']) delete process.env[name];
    resetEnvCache();
  });

  it('are refused when the "private" bucket is the public one', () => {
    Object.assign(process.env, S3, { S3_PRIVATE_BUCKET: 'site-media' });
    resetEnvCache();
    expect(privateStorageAvailable()).toBe(false);
    process.env.S3_PRIVATE_BUCKET = 'site-private';
    resetEnvCache();
    expect(privateStorageAvailable()).toBe(true);
  });
});

// ── 6. The public read connection cannot write ─────────────────────────────

describe('read-only guard', () => {
  it('judges every statement, past comments, strings and common table expressions', () => {
    for (const statement of [
      'INSERT INTO settings VALUES (1)',
      '  /* harmless */ DELETE FROM entries',
      '-- a comment\nUPDATE entries SET title = 1',
      'SELECT 1; DROP TABLE entries',
      'WITH x AS (SELECT 1) INSERT INTO settings (key, value, updated_at) SELECT 1, 2, 3',
      'with x as (select 1) delete from entries',
      'PRAGMA query_only = 0',
      'ATTACH DATABASE \'other.db\' AS other',
    ]) expect(isWriteStatement(statement), statement).toBe(true);
    for (const statement of [
      'SELECT * FROM entries WHERE title = \'insert into x\'',
      'SELECT "delete" FROM entries',
      'WITH x AS (SELECT 1) SELECT * FROM x',
    ]) expect(isWriteStatement(statement), statement).toBe(false);
  });

  it('refuses a disguised write sent on the read connection, and still reads', async () => {
    const client = (publicRead() as unknown as { $client: { execute(sql: string): Promise<unknown> } }).$client;
    await expect(client.execute('SELECT 1')).resolves.toBeTruthy();
    for (const attack of ['WITH x AS (SELECT 1) INSERT INTO settings (key, value, updated_at) SELECT \'k\', \'v\', 0', 'SELECT 1; DELETE FROM entries']) {
      let error: unknown = null;
      try { await client.execute(attack); } catch (caught) { error = caught; }
      expect(isReadOnlyViolation(error), attack).toBe(true);
    }
  });
});

// ── 7. One key per purpose ─────────────────────────────────────────────────

describe('signing keys are separate per purpose', () => {
  it('never lets a public form token pass as a CSRF token', () => {
    const binding = 'session-id';
    const ts = Date.now().toString(36);
    expect(signFor('csrf', `${binding}:${ts}`)).not.toBe(signFor('form-token', `${binding}:${ts}`));
    // Anyone can get a form token by opening a page; with the binding as the form key it must still be worthless.
    expect(verifyCsrfToken(issueFormToken(binding), binding)).toBe(false);
    expect(verifyCsrfToken(issueCsrfToken(binding), binding)).toBe(true);
  });
});

// ── 8. A neighbouring site cannot make the admin browser call the API ──────

describe('Sec-Fetch-Site', () => {
  it('refuses a request another site\'s page made, even with the session cookie', async () => {
    const auth = await asAdmin();
    for (const site of ['same-site', 'cross-site']) {
      const result = await callRoute(contentRoute.GET, `${BASE}/api/admin/v1/content/page`, { segments: ['page'] }, {
        ...auth, headers: { ...auth.headers, 'sec-fetch-site': site },
      });
      expect(result.status, site).toBe(403);
    }
    const [counted] = await adminDb().select().from(securityEventCounts)
      .where(and(eq(securityEventCounts.type, 'api.cross_site'), eq(securityEventCounts.source, '*')));
    expect(counted?.count).toBeGreaterThanOrEqual(2);
    for (const site of ['same-origin', 'none']) {
      const result = await callRoute(contentRoute.GET, `${BASE}/api/admin/v1/content/page`, { segments: ['page'] }, {
        ...auth, headers: { ...auth.headers, 'sec-fetch-site': site },
      });
      expect(result.status, site).toBe(200);
    }
  });
});

// ── 9. The admin API limit holds across ids ────────────────────────────────

describe('admin API rate limit by route', () => {
  it('folds ids, so a new id is not a new bucket', () => {
    expect(routeTemplate('/api/admin/v1/content/page/ent_0123456789abcdef0123456789abcdef'))
      .toBe('/api/admin/v1/content/page/:id');
    expect(routeTemplate('/api/admin/v1/submissions/sub_abcdef0123456789/notes')).toBe('/api/admin/v1/submissions/:id/notes');
    expect(routeTemplate('/api/admin/v1/content/page/123')).toBe('/api/admin/v1/content/page/:id');
    expect(routeTemplate('/api/admin/v1/content/page/reorder')).toBe('/api/admin/v1/content/page/reorder');
  });

  it('limits a sweep of deletions across many ids', async () => {
    const auth = await asAdmin('second@example.com');
    const statuses: number[] = [];
    for (let i = 0; i < 61; i += 1) {
      const id = `ent_${i.toString(16).padStart(32, '0')}`;
      const result = await callRoute(contentRoute.DELETE, `${BASE}/api/admin/v1/content/page/${id}`, { segments: ['page', id] }, { ...auth, method: 'DELETE' });
      statuses.push(result.status);
    }
    expect(statuses.slice(0, 60).every((status) => status === 404)).toBe(true);
    expect(statuses[60]).toBe(429);
  }, 30_000);
});

// ── 10. Entries cannot take the engine's addresses ─────────────────────────

describe('reserved addresses', () => {
  it('refuses a page at an engine address or over a designed page', async () => {
    for (const slug of ['admin', 'api', 'og', 'qa', 'fonts', 'services', 'blog', 'contact']) {
      await expect(createEntry('page', { slug, title: `עמוד ${slug}`, data: { body: 'x' } }, SYSTEM_ACTOR), slug)
        .rejects.toMatchObject({ code: 'slug_reserved', status: 409 });
    }
    // A post whose address would be the categories index.
    await expect(createEntry('post', { slug: 'category', title: 'קטגוריה', data: { excerpt: 'x', body: 'x' } }, SYSTEM_ACTOR))
      .rejects.toMatchObject({ code: 'slug_reserved' });
  });

  it('keeps the accessibility statement\'s page open, as the statement reads it', async () => {
    expect(isReservedPath('/accessibility')).toBe(false);
    const entry = await createEntry('page', { slug: 'accessibility', title: 'הצהרת נגישות', data: { body: 'טקסט' } }, SYSTEM_ACTOR);
    expect(entry.slug).toBe('accessibility');
  });

  it('refuses moving an existing page onto a reserved address', async () => {
    const entry = await createEntry('page', { slug: 'about-us', title: 'אודות', data: { body: 'x' } }, SYSTEM_ACTOR);
    await expect(updateEntry(entry.id, { slug: 'admin', title: 'אודות', data: { body: 'x' } }, SYSTEM_ACTOR, entry.version))
      .rejects.toMatchObject({ code: 'slug_reserved' });
    expect((await getEntry(entry.id))?.slug).toBe('about-us');
  });

  it('refuses a content type routed under an engine address', () => {
    const rogue = { ...contentTypes.find((type) => type.name === 'post')!, name: 'rogue', route: { pattern: '/api/[slug]' } };
    const problems = validateRegistry([...contentTypes, rogue]);
    expect(problems.some((problem) => problem.type === 'rogue')).toBe(true);
    expect(validateRegistry(contentTypes)).toEqual([]);
  });
});

// ── 11. A restore cannot overwrite an edit made meanwhile ──────────────────

describe('restoring a version', () => {
  it('is refused when the entry changed since the screen was loaded', async () => {
    const auth = await asAdmin();
    const entry = await createEntry('page', { slug: 'restore-race', title: 'ראשון', data: { body: 'ראשון' } }, SYSTEM_ACTOR);
    const seen = await updateEntry(entry.id, { slug: 'restore-race', title: 'שני', data: { body: 'שני' } }, SYSTEM_ACTOR, entry.version);
    // Another tab saves in between.
    await updateEntry(entry.id, { slug: 'restore-race', title: 'שלישי', data: { body: 'עבודה שלא תימחק' } }, SYSTEM_ACTOR, seen.version);
    const [oldest] = (await listVersions(entry.id)).slice(-1);
    const url = `${BASE}/api/admin/v1/content/page/${entry.id}/restore`;
    const params = { segments: ['page', entry.id, 'restore'] };

    const stale = await callRoute(contentRoute.POST, url, params, { ...auth, method: 'POST', body: { version: oldest!.version, expectedVersion: seen.version } });
    expect(stale.status).toBe(409);
    expect((await getEntry(entry.id))?.data.body).toBe('עבודה שלא תימחק');

    const current = (await getEntry(entry.id))!.version;
    const fresh = await callRoute(contentRoute.POST, url, params, { ...auth, method: 'POST', body: { version: oldest!.version, expectedVersion: current } });
    expect(fresh.status).toBe(200);
    expect((await getEntry(entry.id))?.data.body).toBe('ראשון');
  });

  it('is sent with the expected version by the history panel', () => {
    const source = readFileSync('src/core/admin/VersionHistory.tsx', 'utf8');
    expect(source).toMatch(/JSON\.stringify\(\{ version, expectedVersion: entryVersion \}\)/);
  });
});

// ── 12. No half-built step-up ──────────────────────────────────────────────

describe('no unused re-authentication window', () => {
  it('does not compute a "recently signed in" flag nothing reads', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) files.push(full);
      }
    };
    walk('src');
    const offenders = files.filter((file) => /recentlyAuthenticated|isRecentlyAuthenticated|REAUTH_WINDOW_MS/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

// ── 13. Warning text in the admin is readable ──────────────────────────────

describe('admin warning badge contrast', () => {
  it('writes ink, not the warning colour, on the warning tint', () => {
    const tint = (fg: string, bg: string, alpha: number) => `#${[1, 3, 5]
      .map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * alpha + parseInt(bg.slice(i, i + 2), 16) * (1 - alpha)).toString(16).padStart(2, '0'))
      .join('')}`;
    const background = tint(theme.colors.warning, theme.colors.surface, 0.1);
    // Why: the warning colour on its own 10% tint is under AA for text.
    expect(contrastRatio(theme.colors.warning, background)).toBeLessThan(4.5);
    expect(contrastRatio(theme.colors.ink, background)).toBeGreaterThanOrEqual(4.5);
    const ui = readFileSync('src/core/admin/ui.tsx', 'utf8');
    expect(ui).toContain("warning: 'bg-warning/10 text-ink'");
    const offenders = readdirSync('src/core/admin')
      .filter((name) => /bg-warning\/10[^'"`]*text-warning|text-warning[^'"`]*bg-warning\/10/.test(readFileSync(path.join('src/core/admin', name), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
