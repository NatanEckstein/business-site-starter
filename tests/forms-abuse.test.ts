import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setRequestContext } from './helpers/route-harness';
import { NextRequest } from 'next/server';
import { and, eq, inArray, like } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { notifications, rateLimits, submissions } from '@core/db/schema/admin';
import { resetEnvCache } from '@core/env';
import { requireForm } from '@core/forms/registry';
import { formResultCookieName, openFormResult, sealFormResult } from '@core/forms/result';
import { issueFormToken, verifyFormToken } from '@core/forms/service';
import { toCsv } from '@core/export/data';
import { submissionEmail } from '@core/integrations/notifications';
import { clientIpHash } from '@core/util/request';
import { RATE_LIMITS } from '@core/security/rate-limit';

import * as formRoute from '../src/app/api/forms/[key]/route';

/**
 * The public enquiry pipeline under attack: rate-limit evasion and lockout,
 * spam controls, hostile input, the sealed no-JavaScript outcome, the return
 * path and the CSV export. Each test asserts the secure behaviour.
 */

const BASE = 'https://test.example.com';
let ipCounter = 0;
const nextIp = () => { const n = ipCounter++; return `198.${Math.floor(n / 250) % 250}.${n % 250}.9`; };
const agedToken = (key: string, ageMs = 10_000) => issueFormToken(key, Date.now() - ageMs);

interface PostOptions { origin?: string | null; referer?: string; accept?: string; ip?: string | null; contentType?: string }

async function post(key: string, body: BodyInit, options: PostOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { host: 'test.example.com', accept: options.accept ?? 'text/html' };
  if (options.ip !== null) headers['x-forwarded-for'] = options.ip ?? nextIp();
  if (options.contentType !== '') headers['content-type'] = options.contentType ?? 'application/x-www-form-urlencoded';
  if (options.origin !== null) headers.origin = options.origin ?? BASE;
  if (options.referer) headers.referer = options.referer;
  setRequestContext({ headers });
  const request = new NextRequest(`${BASE}/api/forms/${key}`, { method: 'POST', headers, body });
  return formRoute.POST(request as never, { params: Promise.resolve({ key }) } as never);
}

const json = (key: string, body: unknown, options: PostOptions = {}) =>
  post(key, JSON.stringify(body), { contentType: 'application/json', accept: 'application/json', ...options });

const enquiry = (name: string, token = agedToken('contact'), extra: Record<string, unknown> = {}) => ({
  values: { name, phone: '050-1234567', message: `פנייה ${name}`, ...extra },
  meta: { formToken: token, consentRequired: true },
  honeypot: '',
});

const rowsLike = (prefix: string) => adminDb().select().from(submissions).where(like(submissions.displayName, `${prefix}%`));

beforeAll(async () => {
  await ensureSchemas();
});

// ── Rate limits ─────────────────────────────────────────────────────────────

describe('rate limits', () => {
  /**
   * The per-network limit is per /64, and one IPv6 customer routinely holds a
   * /48 (65,536 /64s; a free tunnel-broker allocation). A second bucket per
   * /48 caps what rotating through them can store and e-mail.
   */
  it('caps valid enquiries from one IPv6 /48, not just per /64 (one token reused)', async () => {
    const stamp = `v6-${Date.now()}`;
    const token = agedToken('contact');
    const statuses: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      const response = await json('contact', enquiry(`${stamp} ${i}`, token), { ip: `2001:db8:abcd:${(i + 1).toString(16)}::1` });
      statuses.push(response.status);
    }
    const rows = await rowsLike(stamp);
    const queued = await adminDb().select().from(notifications).where(inArray(notifications.subjectId, rows.map((row) => row.id)));
    expect(rows.filter((row) => row.status === 'new').length).toBeLessThanOrEqual(RATE_LIMITS.publicFormWide.limit);
    expect(queued.length).toBeLessThanOrEqual(RATE_LIMITS.publicFormWide.limit);
    expect(statuses.filter((status) => status === 429).length).toBeGreaterThanOrEqual(15 - RATE_LIMITS.publicFormWide.limit);
  });

  /**
   * `TRUSTED_PROXY_COUNT=0` is the documented setting for an app reached
   * directly; production only warns about it. Every visitor then shares one
   * bucket, so six enquiries from anyone lock the form for everyone for 20
   * minutes — repeatable indefinitely. SECURITY.md lists "a visitor locked out
   * by someone else's traffic" as in scope.
   */
  describe('when the client address is unknown', () => {
    beforeEach(async () => {
      await adminDb().delete(rateLimits).where(like(rateLimits.key, '%:anon'));
    });

    it('does not let one caller lock every visitor out (TRUSTED_PROXY_COUNT=0)', async () => {
      process.env.TRUSTED_PROXY_COUNT = '0';
      resetEnvCache();
      try {
        const stamp = `anon-${Date.now()}`;
        for (let i = 0; i < 6; i += 1) await json('contact', enquiry(`${stamp} attacker ${i}`), { ip: '192.0.2.66' });
        const victim = await json('contact', enquiry(`${stamp} victim`), { ip: '203.0.113.200' });
            expect(victim.status).toBe(200);
      } finally {
        delete process.env.TRUSTED_PROXY_COUNT;
        resetEnvCache();
      }
    });

    /**
     * A proxy that writes `address:port` into X-Forwarded-For (some platforms
     * add the client's port) made `isIP()` fail, so with the default settings
     * every visitor landed in the same bucket.
     */
    it('reads an X-Forwarded-For entry that carries a port, so visitors keep their own bucket', async () => {
      setRequestContext({ headers: { 'x-forwarded-for': '198.51.100.7:50123' } });
      const hashed = await clientIpHash();
      setRequestContext({ headers: { 'x-forwarded-for': '198.51.100.7' } });
      expect(hashed).not.toBeNull();
      expect(hashed).toBe(await clientIpHash());
      setRequestContext({ headers: { 'x-forwarded-for': '[2001:db8::7]:443' } });
      expect(await clientIpHash()).not.toBeNull();
      const stamp = `port-${Date.now()}`;
      for (let i = 0; i < 6; i += 1) await json('contact', enquiry(`${stamp} attacker ${i}`), { ip: '198.51.100.7:50123' });
      const victim = await json('contact', enquiry(`${stamp} victim`), { ip: '203.0.113.9:40000' });
      expect(victim.status).toBe(200);
    });
  });

  it('holds: a concurrent burst from one network stores at most the limit', async () => {
    const stamp = `burst-${Date.now()}`;
    const ip = nextIp();
    const token = agedToken('contact');
    const responses = await Promise.all(Array.from({ length: 15 }, (_, i) => json('contact', enquiry(`${stamp} ${i}`, token), { ip })));
    const rows = await rowsLike(stamp);
    expect(rows.length).toBeLessThanOrEqual(5);
    expect(responses.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(10);
  });
});

// ── Render token, honeypot, duplicates ──────────────────────────────────────

describe('spam controls', () => {
  it('holds: a token is bound to its form and cannot be altered', () => {
    expect(verifyFormToken(agedToken('contact'), 'qa-reference', 0)).toMatchObject({ ok: false, reason: 'bad-signature' });
    const [ts, sig] = agedToken('contact').split('.');
    const later = (Number.parseInt(ts!, 36) - 3_600_000).toString(36);
    expect(verifyFormToken(`${later}.${sig}`, 'contact', 0)).toMatchObject({ ok: false, reason: 'bad-signature' });
  });

  /**
   * The duplicate check matches any stored row with the same content — a
   * quarantined one included — and answers "already received" without
   * storing. A genuine visitor whose first attempt was quarantined (password
   * manager filled the `website` trap, a token signed before a SESSION_SECRET
   * rotation) and who sends again is folded into the spam row: no new row, no
   * e-mail.
   */
  it('does not fold a clean resubmission into an earlier quarantined copy', async () => {
    const name = `dedupe-spam-${Date.now()}`;
    const ip = nextIp();
    await json('contact', { ...enquiry(name), honeypot: 'https://autofilled.example' }, { ip });
    const second = await json('contact', enquiry(name), { ip });
    expect(second.status).toBe(200);
    const rows = await rowsLike(name);
    expect(rows.some((row) => row.status === 'new')).toBe(true);
  });
});

// ── Validation and stored text ─────────────────────────────────────────────

describe('validation', () => {
  it('holds: unknown keys, __proto__ and constructor are dropped and nothing is polluted', async () => {
    const name = `proto-${Date.now()}`;
    const body = `{"values":{"name":"${name}","phone":"050-1234567","__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"isAdmin":true,"status":"done"},`
      + `"meta":{"formToken":"${agedToken('contact')}","consentRequired":true,"__proto__":{"consentRequired":true}},"honeypot":"","status":"done"}`;
    const response = await post('contact', body, { contentType: 'application/json', accept: 'application/json' });
    expect(response.status).toBe(200);
    const [row] = await rowsLike(name);
    expect(Object.keys(JSON.parse(row!.data)).sort()).toEqual(['email', 'message', 'name', 'phone', 'topic']);
    expect(row!.status).toBe('new');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('holds: deeply nested JSON, 10,000 keys and wrong types answer 4xx, never 500', async () => {
    const deep = await post('contact', '['.repeat(60_000), { contentType: 'application/json', accept: 'application/json' });
    expect(deep.status).toBe(400);
    const many = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`k${i}`, 1]));
    const wide = await json('contact', { values: { ...many, name: 7, phone: ['x'] }, meta: { formToken: 5 } });
    expect(wide.status).toBe(422);
    const text = await post('contact', 'name=x', { contentType: 'text/plain', accept: 'application/json' });
    expect(text.status).toBe(400);
  });

  /**
   * Text fields keep bidi overrides, isolates and C1 controls. They reach the
   * inbox list (displayName), the e-mail subject (whose filter strips only
   * C0/DEL) and the CSV — enough to make a name render as something else
   * (e.g. a reversed phone number or file name) to the owner.
   */
  it('strips bidi overrides and control characters from stored names and the e-mail subject', async () => {
    const name = `bidi-${Date.now()}‮7654321-050⁦x\u0085y\u0000z`;
    const response = await json('contact', enquiry(name));
    expect(response.status).toBe(200);
    const [row] = await adminDb().select().from(submissions).where(like(submissions.displayName, 'bidi-%')).limit(1);
    const { subject } = submissionEmail(row!, requireForm('contact'), { siteUrl: BASE });
    const dangerous = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u0080-\u009f‪-‮⁦-⁩]/;
    expect(row!.displayName).not.toMatch(dangerous);
    expect(subject).not.toMatch(dangerous);
  });
});

// ── The no-JavaScript answer ───────────────────────────────────────────────

describe('the sealed outcome cookie and the return path', () => {
  /**
   * `openBytes` passes the tag to `setAuthTag` without fixing its length, and
   * Node then accepts GCM tags as short as 4 bytes: a forger needs ~2^32
   * guesses instead of 2^128. Practical impact is small (the cookie only
   * matters inside the attacker's own browser), but it is a crypto weakness in
   * a helper meant for every sealed value.
   */
  it('refuses a sealed value whose GCM tag was truncated', () => {
    const sealed = sealFormResult('contact', '/contact', { status: 'sent' });
    const [v, iv, tag, data] = sealed.split('.');
    const short = Buffer.from(tag!, 'base64url').subarray(0, 4).toString('base64url');
    expect(openFormResult([v, iv, short, data].join('.'), 'contact', '/contact')).toBeNull();
  });

  it('holds: the redirect never leaves the site or lands on an API address', async () => {
    const cases = [
      '/%2F%2Fevil.example/x', '/%5Cevil.example', '/x/%2e%2e/%2e%2e/api/forms/contact', '/%2e%2e/api/x',
      '/\t/evil.example', '/./api/x', 'javascript:alert(1)', '/　/evil', '/%252e%252e/api', 'https:/evil.example',
    ];
    for (const named of cases) {
      const fields = new URLSearchParams([
        ['name', `ret ${Date.now()} ${named}`], ['phone', '050-1234567'], ['consent', 'yes'], ['_token', agedToken('contact')], ['_return', named],
      ]);
      const response = await post('contact', fields, { referer: 'https://evil.example/landing' });
      const location = response.headers.get('location') ?? '';
      expect(location.startsWith('/') && !location.startsWith('//') && !location.startsWith('/\\'), `${named} → ${location}`).toBe(true);
      expect(decodeURIComponent(location.split('#')[0]!).toLowerCase().startsWith('/api'), `${named} → ${location}`).toBe(false);
      // The sealed cookie names the same page the redirect does.
      const cookie = response.headers.getSetCookie().find((line) => line.startsWith(`${formResultCookieName('contact')}=`));
      expect(cookie).toMatch(/HttpOnly/i);
    }
  });

  it('holds: a post from another site, from a sandboxed frame (Origin: null) or with no source is refused', async () => {
    for (const [origin, referer] of [['https://evil.example', undefined], ['null', undefined], [null, undefined], [null, 'https://evil.example/x']] as const) {
      const response = await post('contact', new URLSearchParams([['name', 'x'], ['phone', '050-1234567'], ['consent', 'yes']]), { origin, referer });
      expect(response.status, String(origin)).toBe(403);
      expect(response.headers.getSetCookie()).toEqual([]);
    }
  });
});

// ── CSV export ──────────────────────────────────────────────────────────────

describe('CSV export', () => {
  it('holds: every formula trigger a stored value can start with is neutralised', () => {
    const csv = toCsv(['h'], [['=1+1'], ['+1+1'], ['-1+1'], ['@SUM(A1)'], ['\t=1'], ['\r=1'], ['=HYPERLINK("http://x","y")']]);
    for (const line of csv.split('\r\n').slice(1)) expect(line.startsWith('"\'')).toBe(true);
  });

  it('holds: a text answer cannot begin with whitespace that would hide a formula', async () => {
    const name = `   =HYPERLINK("http://evil.example","x")`;
    const response = await json('contact', enquiry(name, agedToken('contact'), { message: '\n\t =cmd|"/c calc"!A1' }));
    expect(response.status).toBe(200);
    const [row] = await adminDb().select().from(submissions).where(eq(submissions.displayName, name.trim()));
    expect(JSON.parse(row!.data).message.startsWith('=')).toBe(true);
    const csv = toCsv(['m'], [[JSON.parse(row!.data).message]]);
    expect(csv.split('\r\n')[1]!.startsWith('"\'=')).toBe(true);
  });
});

void and;
