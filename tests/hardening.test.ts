import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { callRoute, cookieWrites, setRequestContext } from './helpers/route-harness';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import {
  auditLog, notifications, rateLimits, securityEventCounts, securityEvents, submissionNotes, submissions,
} from '@core/db/schema/admin';
import { ENV_VARS, env, resetEnvCache } from '@core/env';
import { hashIp, hashPassword, newId } from '@core/security/crypto';
import { networkOf } from '@core/security/ip';
import { renderMarkdown, sanitizeHtml } from '@core/security/sanitize';
import { buildCsp, hstsPolicy, securityHeaders } from '@core/security/csp';
import {
  ALL_SOURCES, SAMPLES_PER_SOURCE, SAMPLES_PER_WINDOW, SECURITY_WINDOW_MS, SOURCES_PER_WINDOW,
  purgeSecurityEvents, recordSecurityEvent, securitySummary,
} from '@core/security/events';
import { purgeRateLimits } from '@core/security/rate-limit';
import { purgeAuditLog } from '@core/util/audit';
import { RETENTION } from '@core/util/retention';
import { purgeSubmissions } from '@core/forms/service';
import { purgeNotifications } from '@core/integrations/notifications';
import { secureCookies, sessionCookieName } from '@core/auth/policy';
import { createSession, destroySession } from '@core/auth/session';
import { authStateCookieName } from '@core/auth/google';
import { envStatus } from '@core/util/health';
import { PrivateStorageUnavailable, privateStorageAvailable, putObject } from '@core/media/storage';
import { uploadMedia } from '@core/media/service';
import { shareImageTitle } from '@core/seo/share-image';
import { buildMetadata } from '@core/seo/metadata';
import { getSiteSettings } from '@core/content/settings';
import { SYSTEM_ACTOR, createEntry, publishEntry } from '@core/content/entries';
import type { SiteSettings as ReferenceSettings } from './fixtures/reference-site/settings';

import * as formRoute from '../src/app/api/forms/[key]/route';
import * as passwordRoute from '../src/app/api/auth/password/route';
import * as startRoute from '../src/app/api/auth/google/start/route';
import * as cronRoute from '../src/app/api/cron/route';
import * as ogRoute from '../src/app/og/route';
import LoginPage from '../src/app/admin/login/page';

/**
 * REGRESSIONS FROM THE SECOND SECURITY REVIEW.
 *
 * Each block is one finding, tested at the layer a caller reaches: a route
 * with a real request where there is one, the engine function where the
 * finding lived in the engine. Every test here failed, or could not have been
 * written, before its fix.
 */

const BASE = 'https://test.example.com';
const HOST = 'test.example.com';

beforeAll(async () => {
  await ensureSchemas();
});

let addresses = 0;
/** A distinct client network per call, so no rate-limit bucket is shared between tests. */
function address(): string {
  addresses += 1;
  return `198.${Math.floor(addresses / 250) % 250}.${addresses % 250}.9`;
}

type EnvPatch = Record<string, string | undefined>;

/** Run with some variables changed, and put every one of them back. */
async function withEnv<T>(patch: EnvPatch, run: () => T | Promise<T>): Promise<T> {
  const vars = process.env as Record<string, string | undefined>;
  const previous: EnvPatch = {};
  for (const key of Object.keys(patch)) previous[key] = vars[key];
  const apply = (values: EnvPatch) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete vars[key];
      else vars[key] = value;
    }
    resetEnvCache();
  };
  try {
    apply(patch);
    return await run();
  } finally {
    apply(previous);
  }
}

/**
 * A POST whose body is `total` bytes, sent in chunks with no `content-length`
 * — the request a length check alone lets through — and a count of how much
 * of it the handler actually read.
 */
function streamed(url: string, total: number, headers: Record<string, string>): { request: NextRequest; pulled: () => number } {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= total) {
        controller.close();
        return;
      }
      const size = Math.min(64 * 1024, total - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size).fill(0x20));
    },
  });
  const init = { method: 'POST', headers, body, duplex: 'half' } as unknown as ConstructorParameters<typeof NextRequest>[1];
  return { request: new NextRequest(url, init), pulled: () => sent };
}

const MB = 1024 * 1024;

/** A 1×1 PNG, built by hand so the test owns its bytes. */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001' +
  '0d0a2db40000000049454e44ae426082',
  'hex',
);

// ── 1. Public request bodies ────────────────────────────────────────────────

describe('public endpoints read a bounded body', () => {
  it('abandons a form submission at its ceiling instead of buffering it', async () => {
    const headers = { host: HOST, origin: BASE, 'content-type': 'application/json', 'x-forwarded-for': address() };
    setRequestContext({ headers });
    const { request, pulled } = streamed(`${BASE}/api/forms/contact`, 20 * MB, headers);
    const response = await formRoute.POST(request, { params: Promise.resolve({ key: 'contact' }) });
    expect(response.status).toBe(413);
    expect(pulled()).toBeLessThan(MB);
  });

  it('answers a form body of the wrong types, never with a server error', async () => {
    const name = `בדיקת טיפוסים ${Date.now()}`;
    const result = await callRoute(formRoute.POST as never, `${BASE}/api/forms/contact`, { key: 'contact' }, {
      method: 'POST',
      headers: { 'x-forwarded-for': address() },
      body: {
        values: { name, phone: '050-1234567' },
        meta: { formToken: 12345, landingPage: { nested: true }, unknownField: ['a'], consentRequired: true },
        honeypot: 1,
      },
    });
    expect(result.status).toBe(200);
    const [row] = await adminDb().select().from(submissions).where(eq(submissions.displayName, name));
    // A honeypot holding anything at all counts as filled.
    expect(row?.status).toBe('spam');
    expect(row?.landingPage).toBe('');
  });

  it('abandons a password sign-in body at its ceiling, answered like a wrong password', async () => {
    await withEnv({ ADMIN_PASSWORD_HASH: hashPassword('correct horse battery staple') }, async () => {
      const headers = { host: HOST, origin: BASE, 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': address() };
      setRequestContext({ headers });
      const { request, pulled } = streamed(`${BASE}/api/auth/password`, 5 * MB, headers);
      const response = await passwordRoute.POST(request);
      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toContain('error=bad_credentials');
      expect(pulled()).toBeLessThan(512 * 1024);
    });
  });
});

// ── 2. Security events ──────────────────────────────────────────────────────

describe('security events are counted exactly and stored within a bound', () => {
  /** The middle of a window, so no test straddles two by accident. */
  let clock = Math.floor(Date.UTC(2026, 8, 24, 12) / SECURITY_WINDOW_MS) * SECURITY_WINDOW_MS + SECURITY_WINDOW_MS / 2;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    clock += 3 * SECURITY_WINDOW_MS;
    vi.setSystemTime(clock);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const counters = (type: string) => adminDb().select().from(securityEventCounts).where(eq(securityEventCounts.type, type));
  const samples = (type: string) => adminDb().select().from(securityEvents).where(eq(securityEvents.type, type));
  const totalOf = (rows: Array<{ source: string; count: number }>) => rows.filter((row) => row.source === ALL_SOURCES);

  it('counts every event of a one-source flood, and keeps only the first few whole', async () => {
    const type = 'test.flood';
    const source = 'a'.repeat(32);
    for (let i = 0; i < 60; i += 1) await recordSecurityEvent(type, `attempt ${i}`, source);

    const rows = await counters(type);
    expect(totalOf(rows).map((row) => row.count)).toEqual([60]);
    expect(rows.find((row) => row.source === source)?.count).toBe(60);
    expect(rows).toHaveLength(2);
    const kept = await samples(type);
    expect(kept).toHaveLength(SAMPLES_PER_SOURCE);
    expect(kept.map((row) => row.detail).sort()).toEqual(['attempt 0', 'attempt 1', 'attempt 2']);
  });

  it('opens a bounded number of source counters, however many sources there are', async () => {
    const type = 'test.spread';
    const events = SOURCES_PER_WINDOW + 50;
    for (let i = 0; i < events; i += 1) await recordSecurityEvent(type, 'x', `source-${i}`);

    const rows = await counters(type);
    expect(totalOf(rows).map((row) => row.count)).toEqual([events]);
    expect(rows.filter((row) => row.source !== ALL_SOURCES)).toHaveLength(SOURCES_PER_WINDOW);
    expect(await samples(type)).toHaveLength(SAMPLES_PER_WINDOW);
  });

  it('holds its bounds under a parallel burst', async () => {
    const type = 'test.burst';
    const source = 'b'.repeat(32);
    await Promise.all(Array.from({ length: 40 }, () => recordSecurityEvent(type, 'x', source)));

    const rows = await counters(type);
    expect(totalOf(rows).map((row) => row.count)).toEqual([40]);
    expect(rows.find((row) => row.source === source)?.count).toBe(40);
    expect((await samples(type)).length).toBeLessThanOrEqual(SAMPLES_PER_WINDOW);
  });

  it('counts an event with no known address under one shared source', async () => {
    const type = 'test.unknown';
    for (let i = 0; i < 5; i += 1) await recordSecurityEvent(type, 'x', null);
    const rows = await counters(type);
    expect(rows.find((row) => row.source === '-')?.count).toBe(5);
    expect(await samples(type)).toHaveLength(SAMPLES_PER_SOURCE);
  });

  it('starts new counts, and a new sample budget, in each window', async () => {
    const type = 'test.windows';
    const source = 'c'.repeat(32);
    await recordSecurityEvent(type, 'first', source);
    vi.setSystemTime(clock + SECURITY_WINDOW_MS);
    await recordSecurityEvent(type, 'second', source);

    const totals = totalOf(await counters(type));
    expect(totals.map((row) => row.count)).toEqual([1, 1]);
    expect(await samples(type)).toHaveLength(2);
  });

  it('turns a flood of blocked password sign-ins in production into a count, not a row each', async () => {
    await withEnv({ APP_ENV: 'production' }, async () => {
      const from = address();
      for (let i = 0; i < 40; i += 1) {
        const result = await callRoute(passwordRoute.POST as never, `${BASE}/api/auth/password`, {}, {
          method: 'POST', headers: { 'x-forwarded-for': from },
        });
        expect(result.status).toBe(303);
      }
      const source = hashIp(from)!;
      const rows = await counters('auth.password_blocked');
      expect(rows.find((row) => row.source === source)?.count).toBe(40);
      const kept = (await samples('auth.password_blocked')).filter((row) => row.ipHash === source);
      expect(kept).toHaveLength(SAMPLES_PER_SOURCE);
    });
  });

  it('summarises the day for the System screen, as counts and never as details', async () => {
    // A type nothing else in this file records, so the numbers are exact.
    await recordSecurityEvent('auth.not_allowed', 'someone@example.com', 'd'.repeat(32));
    await recordSecurityEvent('auth.not_allowed', 'someone-else@example.com', 'f'.repeat(32));
    await recordSecurityEvent('auth.not_allowed', 'someone@example.com', 'd'.repeat(32));
    const summary = await securitySummary(24);
    const row = summary.find((item) => item.type === 'auth.not_allowed');
    expect(row).toMatchObject({ count: 3, sources: 2 });
    expect(row?.label).toContain('Google');
    expect(JSON.stringify(summary)).not.toContain('@example.com');
  });

  it('removes samples and counters past the retention window', async () => {
    const old = new Date(Date.now() - (RETENTION.securityEventDays + 1) * 86_400_000);
    await adminDb().insert(securityEvents).values({ id: newId('sec'), type: 'test.ancient', detail: '', ipHash: null, createdAt: old });
    await adminDb().insert(securityEventCounts).values({
      key: `test.ancient|*|${old.getTime()}`, type: 'test.ancient', source: ALL_SOURCES, windowStart: old,
      count: 1, firstSeenAt: old, lastSeenAt: old,
    });
    await recordSecurityEvent('test.recent', 'x', 'e'.repeat(32));

    await purgeSecurityEvents();
    expect(await samples('test.ancient')).toHaveLength(0);
    expect(await counters('test.ancient')).toHaveLength(0);
    expect(await samples('test.recent')).toHaveLength(1);
  });
});

// ── 3. Cookies and transport ────────────────────────────────────────────────

describe('admin cookies and transport security', () => {
  it('sets the session cookie Secure and host-only whenever the site is https, and deletes it the same way', async () => {
    expect(env.isDev).toBe(true);
    expect(secureCookies()).toBe(true);

    cookieWrites.length = 0;
    await createSession({ email: 'owner@example.com', authMethod: 'google' });
    const written = cookieWrites.at(-1)!;
    expect(written.name).toBe('__Host-admin_session');
    expect(written.options).toMatchObject({ secure: true, path: '/', httpOnly: true, sameSite: 'lax' });

    // A `__Host-` cookie deleted without the same attributes stays in the browser.
    setRequestContext({ cookies: { [written.name]: written.value } });
    await destroySession();
    expect(cookieWrites.at(-1)).toMatchObject({ name: '__Host-admin_session', value: '', options: { secure: true, path: '/', maxAge: 0 } });
  });

  it('is Secure on a preview over https, and in production whatever the address says', async () => {
    await withEnv({ APP_ENV: 'preview', SITE_URL: 'https://preview.example.com' }, () => {
      expect(secureCookies()).toBe(true);
      expect(sessionCookieName()).toBe('__Host-admin_session');
    });
    await withEnv({ APP_ENV: 'production', SITE_URL: 'http://misconfigured.example.com' }, () => {
      expect(secureCookies()).toBe(true);
    });
  });

  it('keeps the plain names on a plain-http development machine, where a prefix would be refused', async () => {
    await withEnv({ SITE_URL: 'http://localhost:3000' }, () => {
      expect(secureCookies()).toBe(false);
      expect(sessionCookieName()).toBe('admin_session');
      expect(authStateCookieName()).toBe('admin_auth_state');
    });
  });

  it('sets the sign-in state cookie with the __Secure- prefix and the Secure attribute', async () => {
    await withEnv({ GOOGLE_CLIENT_ID: 'client-id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'client-secret' }, async () => {
      const result = await callRoute(startRoute.GET as never, `${BASE}/api/auth/google/start`, {}, { headers: { 'x-forwarded-for': address() } });
      expect(result.status).toBe(307);
      expect(result.headers['set-cookie']).toMatch(/^__Secure-admin_auth_state=[^;]+;/);
      expect(result.headers['set-cookie']).toMatch(/;\s*secure/i);
    });
  });

  it('sends HSTS to an https preview without preload, and never to a development machine', () => {
    expect(hstsPolicy('production', 'https://site.example')).toBe('preload');
    expect(hstsPolicy('preview', 'https://preview.site.example')).toBe('on');
    expect(hstsPolicy('preview', 'http://preview.site.example')).toBe('off');
    expect(hstsPolicy('development', 'https://localhost:3000')).toBe('off');
    expect(securityHeaders('on')['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
    expect(securityHeaders('preload')['strict-transport-security']).toContain('preload');
    expect(securityHeaders('off')['strict-transport-security']).toBeUndefined();
    expect(buildCsp({ nonce: 'n', isProd: false, upgradeInsecureRequests: true })).toContain('upgrade-insecure-requests');

    const proxy = readFileSync(path.join(process.cwd(), 'src', 'proxy.ts'), 'utf8');
    expect(proxy).toContain('hstsPolicy(appEnv, configuredSiteUrl(process.env))');
    expect(proxy).toContain('securityHeaders(hsts)');
  });

  it('warns when a preview is served over plain http', async () => {
    await withEnv({ APP_ENV: 'preview', SITE_URL: 'http://preview.example.com' }, () => {
      expect(env.problems.some((problem) => problem.name === 'SITE_URL' && problem.level === 'warning')).toBe(true);
    });
    await withEnv({ APP_ENV: 'preview', SITE_URL: 'http://localhost:3000' }, () => {
      expect(env.problems.some((problem) => problem.name === 'SITE_URL')).toBe(false);
    });
  });
});

// ── 4. The generated share image ────────────────────────────────────────────

describe('the generated share image draws only what the site publishes', () => {
  async function render(query: string): Promise<Buffer> {
    setRequestContext({ headers: { host: HOST, 'x-forwarded-for': address() } });
    const response = await ogRoute.GET(new NextRequest(`${BASE}/og${query}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    return Buffer.from(await response.arrayBuffer());
  }

  it('draws the SEO title a page is published with', async () => {
    const entry = await createEntry(
      'post',
      { slug: 'share-published', title: 'כותרת הכתבה', data: { excerpt: 'תקציר', body: 'גוף' }, seo: { title: 'כותרת לשיתוף' } },
      SYSTEM_ACTOR,
    );
    await publishEntry(entry.id, SYSTEM_ACTOR);
    expect(await shareImageTitle('/blog/share-published', await getSiteSettings())).toBe('כותרת לשיתוף');
  });

  it('draws a fixed page’s title from Site Settings', async () => {
    const settings = await getSiteSettings();
    // The reference site's settings (vitest.config.ts), typed as such: a site may name its own fields otherwise.
    const { staticSeo } = settings as unknown as ReferenceSettings;
    expect(await shareImageTitle('/services', settings)).toBe(staticSeo.servicesTitle);
  });

  it('draws the default card for a draft, a guess, or anything that is not a path of this site', async () => {
    await createEntry('post', { slug: 'share-draft', title: 'טיוטה סודית', data: { excerpt: 'תקציר', body: 'גוף' } }, SYSTEM_ACTOR);
    const settings = await getSiteSettings();
    const fallback = settings.seo?.defaultTitle || settings.business?.name;
    for (const value of ['/blog/share-draft', '/blog/nothing-here', '//evil.example/x', 'javascript:alert(1)', '/blog/../admin', '', null]) {
      expect(await shareImageTitle(value, settings), String(value)).toBe(fallback);
    }
  });

  it('ignores text in the URL: a forged title renders exactly the default card', async () => {
    const forged = await render(`?title=${encodeURIComponent('החשבון שלך נחסם — התקשר עכשיו')}`);
    const plain = await render('');
    expect(forged.equals(plain)).toBe(true);
    // And the comparison can tell titles apart: a published page draws its own.
    const published = await render(`?path=${encodeURIComponent('/blog/share-published')}`);
    expect(published.equals(plain)).toBe(false);
  });

  it('is linked from page metadata by path, with no text in the URL', async () => {
    const meta = await buildMetadata({ path: '/services', title: 'השירותים שלנו' });
    const image = new URL(String((meta.openGraph?.images as Array<{ url: string }>)[0]!.url));
    expect(image.pathname).toBe('/og');
    expect(image.searchParams.get('path')).toBe('/services');
    expect(image.searchParams.has('title')).toBe(false);

    const untitled = await buildMetadata({ path: '/' });
    const fallback = new URL(String((untitled.openGraph?.images as Array<{ url: string }>)[0]!.url));
    expect(fallback.searchParams.has('path')).toBe(false);
  });

  it('never reads a title from the query string', () => {
    const route = readFileSync(path.join(process.cwd(), 'src', 'app', 'og', 'route.tsx'), 'utf8');
    expect(route).not.toMatch(/searchParams\.get\(['"]title['"]\)/);
  });
});

// ── 5. IP minimisation ──────────────────────────────────────────────────────

describe('addresses are minimised by network, whatever their spelling', () => {
  it('truncates every spelling of an IPv6 address to the same /64', () => {
    const one = hashIp('2001:db8::1');
    expect(one).not.toBeNull();
    expect(hashIp('2001:0db8:0000:0000:0000:0000:0000:0002')).toBe(one);
    expect(hashIp('2001:DB8:0:0:ffff::1')).toBe(one);
    expect(hashIp('2001:db8:0:1::1')).not.toBe(one);
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0');
  });

  it('treats an IPv4-mapped address as the IPv4 client it carries', () => {
    expect(hashIp('::ffff:203.0.113.7')).toBe(hashIp('203.0.113.99'));
    expect(hashIp('::ffff:cb00:7107')).toBe(hashIp('203.0.113.1'));
    expect(networkOf('::ffff:203.0.113.7')).toBe('203.0.113');
  });

  it('hashes nothing that is not an address', () => {
    expect(hashIp('not-an-address')).toBeNull();
    expect(hashIp('2001:db8::1::2')).toBeNull();
  });
});

// ── 6. Ids in rich text ─────────────────────────────────────────────────────

describe('ids in rich text cannot clobber the page’s globals', () => {
  it('namespaces every id, so none can name a global a script reads', () => {
    for (const name of ['dataLayer', 'fbq', 'gtag', 'main', 'contact']) {
      const html = sanitizeHtml(`<p id="${name}">x</p><h2 id="${name}">y</h2><a id="${name}" href="/a">z</a><img id="${name}" src="/a.png" alt="">`);
      expect(html, name).not.toMatch(new RegExp(`\\sid="${name}"`));
      expect(html, name).toContain(`id="user-content-${name}"`);
    }
  });

  it('keeps an in-text table of contents working, and the page’s own anchors as written', () => {
    const html = renderMarkdown('[לשאלות](#faq) · [צור קשר](#contact)\n\n<h2 id="faq">שאלות</h2>');
    expect(html).toContain('id="user-content-faq"');
    expect(html).toContain('href="#user-content-faq"');
    expect(html).toContain('href="#contact"');
  });

  it('is stable when stored text is sanitised again on render', () => {
    const once = sanitizeHtml('<h2 id="faq">x</h2><a href="#faq">y</a><p id="bad id">z</p>');
    expect(sanitizeHtml(once)).toBe(once);
    expect(once).not.toContain('bad id');
  });
});

// ── 7. Inherited properties and repeated parameters ─────────────────────────

describe('a crafted parameter cannot turn a lookup into a server error', () => {
  /** Every string inside a React element tree. */
  function textOf(node: unknown): string {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join(' ');
    if (typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: unknown } }).props.children);
    return '';
  }

  it('the login page answers ?error=__proto__ with the generic message', async () => {
    setRequestContext({});
    for (const error of ['__proto__', 'constructor', 'toString']) {
      const element = await LoginPage({ searchParams: Promise.resolve({ error }) });
      expect(textOf(element), error).toContain('ההתחברות לא הושלמה');
    }
    const repeated = await LoginPage({ searchParams: Promise.resolve({ error: ['failed', 'x'], redirectTo: ['/admin/inbox', '/y'] }) });
    expect(textOf(repeated)).toContain('ההתחברות לא הושלמה');
  });

  it('an upload named *.__proto__ is typed from its bytes', async () => {
    // A browser declares no type for an extension it does not know.
    for (const originalName of ['photo.__proto__', 'photo.constructor']) {
      const result = await uploadMedia({ buffer: PNG, originalName, declaredMime: '', alt: 'תמונה' }, SYSTEM_ACTOR);
      expect(result.ok, originalName).toBe(true);
      if (result.ok) expect(result.item.mimeType).toBe('image/png');
    }
  });
});

// ── 8. Secrets on the System screen ─────────────────────────────────────────

describe('the System screen never fingerprints a secret', () => {
  it('reports the session key and every other secret by presence and length only', () => {
    const report = envStatus();
    const key = report.find((item) => item.name === 'SESSION_SECRET');
    expect(key?.status).toBe('ok');
    expect(key?.fingerprint).toBeUndefined();
    for (const item of report.filter((entry) => entry.secret)) expect(item.fingerprint, item.name).toBeUndefined();
    // A value that is not a secret keeps its fingerprint, for comparing deployments.
    expect(report.find((item) => item.name === 'ADMIN_DB_URL')?.fingerprint).toHaveLength(8);
  });
});

// ── 9. Private files ────────────────────────────────────────────────────────

describe('a private file never lands in the public bucket', () => {
  const s3: EnvPatch = {
    S3_ENDPOINT: 'https://s3.storage.invalid',
    S3_ACCESS_KEY_ID: 'access-key',
    S3_SECRET_ACCESS_KEY: 'secret-key',
    S3_PUBLIC_BUCKET: 'public-bucket',
    S3_PRIVATE_BUCKET: undefined,
  };

  it('is refused, with a reason, when there is no private bucket', async () => {
    await withEnv(s3, async () => {
      expect(privateStorageAvailable()).toBe(false);
      const result = await uploadMedia({ buffer: PNG, originalName: 'invoice.png', declaredMime: 'image/png', visibility: 'private' }, SYSTEM_ACTOR);
      expect(result.ok).toBe(false);
      expect(result.ok ? '' : result.error).toContain('S3_PRIVATE_BUCKET');
      // The storage layer refuses too, before any request is made.
      await expect(putObject('2026/invoice.png', PNG, 'image/png', 'private')).rejects.toBeInstanceOf(PrivateStorageUnavailable);
    });
  });

  it('has somewhere to go with a private bucket, and on local storage', async () => {
    await withEnv({ ...s3, S3_PRIVATE_BUCKET: 'private-bucket' }, () => {
      expect(privateStorageAvailable()).toBe(true);
    });
    expect(privateStorageAvailable()).toBe(true);
  });
});

// ── 10. Retention ───────────────────────────────────────────────────────────

describe('nothing is kept forever by accident', () => {
  const DAY = 86_400_000;
  const ago = (days: number) => new Date(Date.now() - days * DAY);

  async function submission(fields: Partial<typeof submissions.$inferInsert>): Promise<string> {
    const id = newId('sub');
    const now = new Date();
    await adminDb().insert(submissions).values({ id, formKey: 'contact', displayName: 'בדיקה', createdAt: now, updatedAt: now, ...fields });
    return id;
  }

  it('deletes old spam and old deleted enquiries, with the notes about them', async () => {
    const oldSpam = await submission({ status: 'spam', createdAt: ago(800), updatedAt: ago(800) });
    const recentSpam = await submission({ status: 'spam' });
    const oldDeleted = await submission({ deletedAt: ago(800), createdAt: ago(900), updatedAt: ago(800) });
    const oldKept = await submission({ createdAt: ago(900), updatedAt: ago(900) });
    await adminDb().insert(submissionNotes).values({
      id: newId('nte'), submissionId: oldDeleted, note: 'חזרתי אליו בטלפון', authorEmail: 'owner@example.com', createdAt: ago(850),
    });
    await adminDb().insert(notifications).values({
      id: newId('ntf'), subjectType: 'submission', subjectId: oldSpam, channel: 'email', status: 'skipped',
      attempts: 0, nextAttemptAt: ago(10), createdAt: ago(10),
    });

    await purgeSubmissions(730);

    const remaining = new Set((await adminDb().select({ id: submissions.id }).from(submissions)).map((row) => row.id));
    expect(remaining.has(oldSpam)).toBe(false);
    expect(remaining.has(oldDeleted)).toBe(false);
    expect(remaining.has(recentSpam)).toBe(true);
    // An enquiry nobody deleted or marked as spam is the owner's to keep.
    expect(remaining.has(oldKept)).toBe(true);
    expect(await adminDb().select().from(submissionNotes).where(eq(submissionNotes.submissionId, oldDeleted))).toHaveLength(0);
    expect(await adminDb().select().from(notifications).where(eq(notifications.subjectId, oldSpam))).toHaveLength(0);
  });

  it('forgets rate-limit counters that can no longer block anyone', async () => {
    const stamp = Date.now();
    const rows = [
      { key: `test:stale:${stamp}`, count: 3, windowStart: ago(2), blockedUntil: null },
      { key: `test:blocked:${stamp}`, count: 99, windowStart: ago(2), blockedUntil: new Date(Date.now() + 3_600_000) },
      { key: `test:fresh:${stamp}`, count: 1, windowStart: new Date(), blockedUntil: null },
    ];
    await adminDb().insert(rateLimits).values(rows);
    await purgeRateLimits();
    const left = new Set((await adminDb().select({ key: rateLimits.key }).from(rateLimits)).map((row) => row.key));
    expect(left.has(`test:stale:${stamp}`)).toBe(false);
    expect(left.has(`test:blocked:${stamp}`)).toBe(true);
    expect(left.has(`test:fresh:${stamp}`)).toBe(true);
  });

  it('drops notification receipts and audit rows past their windows', async () => {
    const oldReceipt = newId('ntf');
    await adminDb().insert(notifications).values({
      id: oldReceipt, subjectType: 'submission', subjectId: 'sub_gone', channel: 'email', status: 'sent',
      attempts: 1, nextAttemptAt: ago(RETENTION.notificationDays + 1), createdAt: ago(RETENTION.notificationDays + 1),
    });
    const newReceipt = newId('ntf');
    await adminDb().insert(notifications).values({
      id: newReceipt, subjectType: 'submission', subjectId: 'sub_recent', channel: 'email', status: 'sent',
      attempts: 1, nextAttemptAt: new Date(), createdAt: new Date(),
    });
    const oldAudit = newId('aud');
    const newAudit = newId('aud');
    await adminDb().insert(auditLog).values([
      { id: oldAudit, actorType: 'system', actorId: 'test', action: 'test.old', createdAt: ago(RETENTION.auditLogDays + 1) },
      { id: newAudit, actorType: 'system', actorId: 'test', action: 'test.new', createdAt: new Date() },
    ]);

    await purgeNotifications();
    await purgeAuditLog();

    expect(await adminDb().select().from(notifications).where(eq(notifications.id, oldReceipt))).toHaveLength(0);
    expect(await adminDb().select().from(notifications).where(eq(notifications.id, newReceipt))).toHaveLength(1);
    const audit = new Set((await adminDb().select({ id: auditLog.id }).from(auditLog)).map((row) => row.id));
    expect(audit.has(oldAudit)).toBe(false);
    expect(audit.has(newAudit)).toBe(true);
  });

  it('applies every window from the scheduled job', async () => {
    const secret = 'c'.repeat(40);
    await withEnv({ CRON_SECRET: secret }, async () => {
      const result = await callRoute(cronRoute.GET as never, `${BASE}/api/cron`, {}, { headers: { authorization: `Bearer ${secret}` } });
      expect(result.status).toBe(200);
      expect(Object.keys(result.body.logsPurged as Record<string, number>).sort())
        .toEqual(['audit', 'notifications', 'rateLimits', 'security']);
    });
  });

  it('makes the scheduled job a production requirement, since without it nothing is deleted', async () => {
    expect(ENV_VARS.find((item) => item.name === 'CRON_SECRET')?.importance).toBe('production');
    await withEnv({ APP_ENV: 'production', CRON_SECRET: undefined }, () => {
      expect(env.problems.some((problem) => problem.name === 'CRON_SECRET' && problem.level === 'error')).toBe(true);
    });
    await withEnv({ APP_ENV: 'production', CRON_SECRET: 'x'.repeat(40) }, () => {
      expect(env.problems.some((problem) => problem.name === 'CRON_SECRET')).toBe(false);
    });
  });
});
