import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { callRoute, setRequestContext } from './helpers/route-harness';

/**
 * Hostile requests to the media file route, local storage, the headers a
 * stored file is served with, and the proxy's media policy.
 *
 * Local storage resolves `.data/uploads` against `process.cwd()` when the
 * module loads, so the working directory is pointed at a scratch folder before
 * any storage module is imported. That folder also holds canary copies of the
 * files a traversal would want: `.env.local` and the SQLite databases.
 *
 * Every assertion is the secure behaviour.
 */

const root = mkdtempSync(path.join(tmpdir(), 'media-route-hostile-'));
vi.spyOn(process, 'cwd').mockReturnValue(root);

const CANARY = 'QA_MEDIA_CANARY_7c1e';
const BASE = 'https://test.example.com';

type Route = typeof import('../src/app/api/media/file/[...path]/route');
type UploadRoute = typeof import('../src/app/api/admin/v1/media/route');
let fileRoute: Route;
let uploadRoute: UploadRoute;
let uploadMedia: typeof import('@core/media/service').uploadMedia;
let SYSTEM_ACTOR: typeof import('@core/content/entries').SYSTEM_ACTOR;
let MEDIA_CSP: string;

/** A 1×1 PNG. */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001' +
  '0d0a2db40000000049454e44ae426082',
  'hex',
);

async function asAdmin(): Promise<{ cookies: Record<string, string>; headers: Record<string, string> }> {
  const { adminDb } = await import('@core/db/client');
  const { sessions } = await import('@core/db/schema/admin');
  const { sha256 } = await import('@core/security/crypto');
  const { issueCsrfToken } = await import('@core/security/csrf');
  const { sessionCookieName } = await import('@core/auth/policy');
  const secret = `qa-session-${Math.random().toString(36).slice(2)}`;
  const id = sha256(secret);
  const now = new Date();
  await adminDb().insert(sessions).values({
    id, adminEmail: 'owner@example.com', authMethod: 'google', createdAt: now, lastSeenAt: now,
    expiresAt: new Date(now.getTime() + 3_600_000), reauthAt: now, ipHash: null, userAgent: 'qa', revokedAt: null,
  });
  return { cookies: { [sessionCookieName()]: secret }, headers: { 'x-csrf-token': issueCsrfToken(id) } };
}

async function get(segments: string[], cookies?: Record<string, string>) {
  return callRoute(fileRoute.GET as never, `${BASE}/api/media/file/${segments.map(encodeURIComponent).join('/')}`, { path: segments }, { cookies, origin: null });
}

/** The stored key of an upload, from its URL. */
function segmentsOf(url: string): string[] {
  return url.replace(/^\/api\/media\/file\//, '').split('/');
}

beforeAll(async () => {
  mkdirSync(path.join(root, '.data', 'uploads', 'public'), { recursive: true });
  mkdirSync(path.join(root, '.data', 'uploads', 'private', '2026'), { recursive: true });
  writeFileSync(path.join(root, '.env.local'), `SESSION_SECRET=${CANARY}\n`);
  writeFileSync(path.join(root, '.data', 'admin.db'), CANARY);
  writeFileSync(path.join(root, '.data', 'uploads', 'canary.txt'), CANARY);
  writeFileSync(path.join(root, '.data', 'uploads', 'private', '2026', 'secret.pdf'), `%PDF-1.4 ${CANARY}`);

  const { ensureSchemas } = await import('@core/db/client');
  await ensureSchemas();
  fileRoute = await import('../src/app/api/media/file/[...path]/route');
  uploadRoute = await import('../src/app/api/admin/v1/media/route');
  ({ uploadMedia } = await import('@core/media/service'));
  ({ SYSTEM_ACTOR } = await import('@core/content/entries'));
  ({ MEDIA_CSP } = await import('@core/media/serving'));
  const { storageMode } = await import('@core/media/storage');
  expect(storageMode()).toBe('local');
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('traversal on the file route never leaves the upload folder', () => {
  // The segments as Next hands them over: already percent-decoded, one array
  // entry per `/` in the request path (a decoded `%2F` stays inside its entry).
  const attempts: string[][] = [
    ['public', '..', '..', '..', '.env.local'],
    ['public', '..', '..', 'admin.db'],
    ['public', '../../../.env.local'],
    ['public', '2026', '..', '..', 'canary.txt'],
    ['public', '..', 'canary.txt'],
    ['public', '..\\..\\..\\.env.local'],
    ['public', '.', '.', '..', 'canary.txt'],
    ['public', '/', '..', 'canary.txt'],
    ['public', `${root}/.env.local`],
    ['public', '%2e%2e', '%2e%2e', '%2e%2e', '.env.local'],
    ['public', '‥', 'canary.txt'],
    ['public', '．．', 'canary.txt'],
    ['public', 'canary.txt\u0000.png'],
    ['public', '..\u0000', 'canary.txt'],
    ['public/..', 'canary.txt'],
    ['PUBLIC', '..', 'canary.txt'],
    ['private', '..', 'canary.txt'],
    ['private', '2026', 'secret.pdf'],
    ['public', '..', 'private', '2026', 'secret.pdf'],
  ];

  for (const segments of attempts) {
    it(`refuses ${JSON.stringify(segments)}`, async () => {
      const result = await get(segments);
      expect(result.status).not.toBe(200);
      expect(JSON.stringify(result.body)).not.toContain(CANARY);
    });
  }

  it('serves a private file to a signed-in admin only', async () => {
    expect((await get(['private', '2026', 'secret.pdf'])).status).toBe(404);
    const admin = await asAdmin();
    const result = await get(['private', '2026', 'secret.pdf'], admin.cookies);
    expect(result.status).toBe(200);
    expect(result.headers['content-disposition']).toMatch(/^attachment/);
    expect(result.headers['cache-control']).toContain('no-store');
  });
});

describe('every stored type reaches the browser with nosniff, a sandbox and the right disposition', () => {
  const cases: Array<{ name: string; buffer: Buffer; mime: string; inline: boolean }> = [
    { name: 'png', buffer: PNG, mime: 'image/png', inline: true },
    { name: 'gif-html-polyglot', buffer: Buffer.from('GIF89a<html><script>alert(document.domain)</script></html>'), mime: 'image/gif', inline: true },
    { name: 'jpeg-html-polyglot', buffer: Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.from('<html><script>alert(1)</script>')]), mime: 'image/jpeg', inline: true },
    { name: 'pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<</OpenAction<</S/JavaScript/JS(app.alert(1))>>>>endobj'), mime: 'application/pdf', inline: false },
    { name: 'svg', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'), mime: 'image/svg+xml', inline: false },
  ];

  for (const testCase of cases) {
    it(`${testCase.name}`, async () => {
      const uploaded = await uploadMedia({ buffer: testCase.buffer, originalName: `qa.${testCase.name}`, declaredMime: testCase.mime }, SYSTEM_ACTOR);
      expect(uploaded.ok).toBe(true);
      if (!uploaded.ok) return;
      const result = await get(segmentsOf(uploaded.item.url));
      expect(result.status).toBe(200);
      expect(result.headers['content-type']).toBe(testCase.mime);
      expect(result.headers['x-content-type-options']).toBe('nosniff');
      expect(result.headers['content-security-policy']).toBe(MEDIA_CSP);
      expect(result.headers['content-security-policy']).toMatch(/(^|;\s*)sandbox(;|$)/);
      expect(result.headers['content-disposition']).toMatch(testCase.inline ? /^inline$/ : /^attachment; filename="[A-Za-z0-9._-]+"$/);
    });
  }
});

describe('the proxy applies the media policy to every spelling of a media path', () => {
  it('sets MEDIA_CSP for plain and percent-encoded visibility segments', async () => {
    const { default: proxy } = await import('../src/proxy');
    for (const pathname of [
      '/api/media/file/public/2026/a.png',
      '/api/media/file/%70ublic/2026/a.png',
      '/api/media/file/public/2026%2Fa.png',
      '/api/media/./file/public/2026/a.png',
      '/api/media/x/../file/public/2026/a.png',
    ]) {
      const response = await proxy(new NextRequest(`${BASE}${pathname}`));
      expect(response.headers.get('content-security-policy'), pathname).toBe(MEDIA_CSP);
      expect(response.headers.get('x-content-type-options'), pathname).toBe('nosniff');
    }
  });
});

describe('the upload endpoint answers in bounded time', () => {
  /**
   * End to end through `POST /api/admin/v1/media`: a 2.5 KB SVG that a
   * designer could hand the owner as "the logo" holds the request (and, on a
   * single Node process, every other request) for seconds; the time grows
   * with the cube of the file size. See svg-hostile.test.ts.
   */
  it('a small hostile SVG does not hold the upload request for seconds', async () => {
    const admin = await asAdmin();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><style>url(${' '.repeat(2500)}</style></svg>`;
    const form = new FormData();
    form.set('file', new File([svg], 'logo.svg', { type: 'image/svg+xml' }));
    const cookie = Object.entries(admin.cookies).map(([name, value]) => `${name}=${value}`).join('; ');
    const headers = { host: 'test.example.com', origin: BASE, cookie, ...admin.headers };
    setRequestContext({ cookies: admin.cookies, headers });
    const request = new NextRequest(`${BASE}/api/admin/v1/media`, { method: 'POST', headers, body: form });

    const started = performance.now();
    const response = await uploadRoute.POST(request);
    const ms = performance.now() - started;
    expect(response.status).toBe(400);
    expect(ms, `upload of a ${svg.length}-byte SVG took ${Math.round(ms)} ms`).toBeLessThan(1000);
  }, 120_000);
});

describe('the upload endpoint keeps the limit the admin shows', () => {
  /**
   * Vercel refuses a request body over 4.5 MB before the site sees it, so a
   * limit above that is a promise production cannot keep. The admin's limit,
   * with the form around the file, fits under it, and the route holds every
   * host to the same number, so a test on a computer finds what the live site
   * would refuse.
   */
  it('fits, with the form around the file, under Vercel\'s 4.5 MB request cap', async () => {
    const { MAX_ADMIN_UPLOAD_BYTES, ADMIN_UPLOAD_LIMIT_LABEL } = await import('@core/media/limits');
    expect(MAX_ADMIN_UPLOAD_BYTES + 64 * 1024).toBeLessThan(4_500_000);
    expect(ADMIN_UPLOAD_LIMIT_LABEL).toBe('4MB');
  });

  it('refuses a file over the limit with the reason, and accepts one at it', async () => {
    const { MAX_ADMIN_UPLOAD_BYTES, ADMIN_UPLOAD_TOO_LARGE } = await import('@core/media/limits');
    const admin = await asAdmin();
    const cookie = Object.entries(admin.cookies).map(([name, value]) => `${name}=${value}`).join('; ');
    const headers = { host: 'test.example.com', origin: BASE, cookie, ...admin.headers };
    const upload = async (bytes: number) => {
      const png = Buffer.alloc(bytes);
      PNG.copy(png);
      const form = new FormData();
      form.set('file', new File([png], 'photo.png', { type: 'image/png' }));
      form.set('alt', 'תמונה לבדיקה');
      setRequestContext({ cookies: admin.cookies, headers });
      return uploadRoute.POST(new NextRequest(`${BASE}/api/admin/v1/media`, { method: 'POST', headers, body: form }));
    };

    const over = await upload(MAX_ADMIN_UPLOAD_BYTES + 1);
    expect(over.status).toBe(413);
    expect((await over.json()).error.message).toBe(ADMIN_UPLOAD_TOO_LARGE);

    const at = await upload(MAX_ADMIN_UPLOAD_BYTES);
    expect(at.status).toBe(201);
  }, 120_000);
});
