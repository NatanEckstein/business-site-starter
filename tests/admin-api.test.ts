import { beforeAll, describe, expect, it } from 'vitest';
import { callRoute, setRequestContext } from './helpers/route-harness';
import { ensureSchemas, adminDb } from '@core/db/client';
import { sessions } from '@core/db/schema/admin';
import { sha256 } from '@core/security/crypto';
import { issueCsrfToken } from '@core/security/csrf';
import { sessionCookieName } from '@core/auth/policy';
import { SYSTEM_ACTOR, createEntry, getEntry, getEntryBySlug, getPublished, publishEntry, listRedirects, listVersions } from '@core/content/entries';
import { clientIp } from '@core/util/request';
import { resetEnvCache } from '@core/env';

import * as contentRoute from '../src/app/api/admin/v1/content/[...segments]/route';
import * as redirectsRoute from '../src/app/api/admin/v1/redirects/[[...id]]/route';
import * as submissionsRoute from '../src/app/api/admin/v1/submissions/[[...segments]]/route';
import { MAX_JSON_BODY_BYTES } from '@core/api/body';

/**
 * THE ADMIN API, CALLED THE WAY A CALLER CALLS IT.
 *
 * Every rule here is enforced by `withAdmin` and by the route in front of the
 * service, so testing the service function underneath would prove the wrong
 * thing: that the engine *can* refuse, not that the endpoint *does* ask. These
 * tests go through the exported handlers with a real `Request`.
 */

const BASE = 'https://test.example.com';

beforeAll(async () => {
  await ensureSchemas();
});

/** A signed-in admin: a session row plus the cookie and CSRF token it implies. */
async function asAdmin(): Promise<{ cookies: Record<string, string>; headers: Record<string, string> }> {
  const secret = `session-secret-${Math.random().toString(36).slice(2)}`;
  const id = sha256(secret);
  const now = new Date();
  await adminDb().insert(sessions).values({
    id,
    adminEmail: 'owner@example.com',
    authMethod: 'google',
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    reauthAt: now,
    ipHash: null,
    userAgent: 'test',
    revokedAt: null,
  });
  return {
    cookies: { [sessionCookieName()]: secret },
    headers: { 'x-csrf-token': issueCsrfToken(id) },
  };
}


describe('authentication', () => {
  it('refuses an unauthenticated request', async () => {
    const result = await callRoute(contentRoute.GET, `${BASE}/api/admin/v1/content/page`, { segments: ['page'] });
    expect(result.status).toBe(401);
  });

  // The admin API has one way in, a session. A bearer header is not another.
  it('refuses a bearer token in place of a session', async () => {
    const result = await callRoute(
      contentRoute.GET,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      { headers: { authorization: 'Bearer sk_not-real' } },
    );
    expect(result.status).toBe(401);
  });

  it('lets a signed-in admin read', async () => {
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.GET,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      auth,
    );
    expect(result.status).toBe(200);
  });
});

describe('cross-origin writes and CSRF', () => {
  it('refuses a write whose Origin is another site', async () => {
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      { ...auth, method: 'POST', origin: 'https://evil.test', body: { title: 'x', data: {} } },
    );
    expect(result.status).toBe(403);
    expect((result.body.error as { code: string }).code).toBe('cross_origin');
  });

  it('refuses a write with no Origin and no Referer at all', async () => {
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      { ...auth, method: 'POST', origin: null, body: { title: 'x', data: {} } },
    );
    expect(result.status).toBe(403);
  });

  it('refuses a same-origin write without a CSRF token', async () => {
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      { cookies: auth.cookies, method: 'POST', body: { title: 'x', data: {} } },
    );
    expect(result.status).toBe(403);
    expect((result.body.error as { code: string }).code).toBe('csrf_failed');
  });

  it('refuses a CSRF token issued for a different session', async () => {
    const auth = await asAdmin();
    const other = await asAdmin();
    const result = await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      { cookies: auth.cookies, headers: other.headers, method: 'POST', body: { title: 'x', data: {} } },
    );
    expect(result.status).toBe(403);
  });
});

describe('publishing is an action, never a field', () => {
  /**
   * Publishing is what puts content in front of the public. The status field
   * would be the back door: a caller that could send `status: "published"`
   * would mark an entry live without copying it to the content database, and
   * `republishAll` would later push it. So status is not a field at all, even
   * for an admin who may publish: the only way is the publish action.
   */
  it('refuses a save that sends status=published', async () => {
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      {
        ...auth,
        method: 'POST',
        body: { title: 'ניסיון פרסום', slug: 'sneaky-publish', data: { body: 'טקסט' }, status: 'published' },
      },
    );
    expect(result.status).toBe(400);
    expect(await getEntryBySlug('page', 'sneaky-publish')).toBeNull();
  });

  it('refuses the same on an update', async () => {
    const entry = await createEntry(
      'page',
      { slug: 'sneaky-patch', title: 'טיוטה', data: { body: 'טקסט' } },
      SYSTEM_ACTOR,
    );
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.PATCH,
      `${BASE}/api/admin/v1/content/page/${entry.id}`,
      { segments: ['page', entry.id] },
      { ...auth, method: 'PATCH', body: { title: 'טיוטה', data: { body: 'טקסט' }, status: 'published' } },
    );
    expect(result.status).toBe(400);
    expect((await getEntry(entry.id))?.status).toBe('draft');
  });

  it('refuses a status change even from a caller that may publish', async () => {
    const entry = await createEntry(
      'page',
      { slug: 'publisher-shortcut', title: 'טיוטה', data: { body: 'טקסט' } },
      SYSTEM_ACTOR,
    );
    const auth = await asAdmin();
    const shortcut = await callRoute(
      contentRoute.PATCH,
      `${BASE}/api/admin/v1/content/page/${entry.id}`,
      { segments: ['page', entry.id] },
      { ...auth, method: 'PATCH', body: { title: 'טיוטה', data: { body: 'טקסט' }, status: 'published' } },
    );
    expect(shortcut.status).toBe(400);
    expect((await getEntry(entry.id))?.status).toBe('draft');
    expect(await getPublished('page', 'publisher-shortcut')).toBeNull();

    // A published entry cannot be marked "draft" or "archived" by a save
    // either: its public copy would stay live while the admin says otherwise.
    await publishEntry(entry.id, SYSTEM_ACTOR);
    const current = await getEntry(entry.id);
    for (const status of ['draft', 'archived']) {
      const result = await callRoute(
        contentRoute.PATCH,
        `${BASE}/api/admin/v1/content/page/${entry.id}`,
        { segments: ['page', entry.id] },
        { ...auth, method: 'PATCH', body: { title: 'טיוטה', data: { body: 'טקסט' }, version: current?.version, status } },
      );
      expect(result.status).toBe(400);
    }
    expect((await getEntry(entry.id))?.status).toBe('published');
    expect(await getPublished('page', 'publisher-shortcut')).not.toBeNull();

    // Echoing the current status back — which the editor does — is fine.
    const echo = await callRoute(
      contentRoute.PATCH,
      `${BASE}/api/admin/v1/content/page/${entry.id}`,
      { segments: ['page', entry.id] },
      { ...auth, method: 'PATCH', body: { title: 'טיוטה מעודכנת', data: { body: 'טקסט' }, version: current?.version, status: 'published' } },
    );
    expect(echo.status).toBe(200);
  });

  it('treats a malformed list query as the default, not as NaN', async () => {
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.GET,
      `${BASE}/api/admin/v1/content/page?limit=abc&offset=-5`,
      { segments: ['page'] },
      { ...auth },
    );
    expect(result.status).toBe(200);
    expect(Array.isArray(result.body.entries)).toBe(true);
    const unknown = await callRoute(
      contentRoute.GET,
      `${BASE}/api/admin/v1/content/page?status=secret`,
      { segments: ['page'] },
      { ...auth },
    );
    expect(unknown.status).toBe(400);
  });

  it('allows a draft save, which is what a save is for', async () => {
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      { ...auth, method: 'POST', body: { title: 'טיוטה תקינה', slug: 'ordinary-draft', data: { body: 'טקסט' } } },
    );
    expect(result.status).toBe(201);
    expect((result.body.entry as { status: string }).status).toBe('draft');
  });
});

/**
 * One route serves every content type, so the type in the path is the only
 * thing binding an id to a type. Without that check, `/content/page/<id>` is a
 * way to reach any entry of any type — and to run any of the actions on it.
 */
describe('an id in the path must belong to the type in the path', () => {
  it('refuses to read, patch, delete, publish or restore across types', async () => {
    const post = await createEntry(
      'post',
      { slug: 'cross-type-target', title: 'כתבה', data: { body: 'טקסט', excerpt: 'תקציר' } },
      SYSTEM_ACTOR,
    );
    const auth = await asAdmin();
    const wrongType = { segments: ['page', post.id] };
    const url = `${BASE}/api/admin/v1/content/page/${post.id}`;

    expect((await callRoute(contentRoute.GET, url, wrongType, auth)).status).toBe(404);
    expect((await callRoute(contentRoute.GET, `${url}/versions`, { segments: ['page', post.id, 'versions'] }, auth)).status).toBe(404);
    expect((await callRoute(contentRoute.GET, `${url}/impact`, { segments: ['page', post.id, 'impact'] }, auth)).status).toBe(404);
    expect((await callRoute(contentRoute.PATCH, url, wrongType, { ...auth, method: 'PATCH', body: { title: 'נחטף' } })).status).toBe(404);
    expect((await callRoute(contentRoute.POST, `${url}/publish`, { segments: ['page', post.id, 'publish'] }, { ...auth, method: 'POST', body: {} })).status).toBe(404);
    expect((await callRoute(contentRoute.POST, `${url}/restore`, { segments: ['page', post.id, 'restore'] }, { ...auth, method: 'POST', body: { version: 1 } })).status).toBe(404);
    expect((await callRoute(contentRoute.DELETE, url, wrongType, { ...auth, method: 'DELETE' })).status).toBe(404);

    // Untouched throughout.
    const after = await getEntry(post.id);
    expect(after?.title).toBe('כתבה');
    expect(after?.type).toBe('post');
  });

  it('still works through the right type', async () => {
    const post = await createEntry(
      'post',
      { slug: 'right-type', title: 'כתבה נכונה', data: { body: 'טקסט', excerpt: 'תקציר' } },
      SYSTEM_ACTOR,
    );
    const auth = await asAdmin();
    const result = await callRoute(
      contentRoute.GET,
      `${BASE}/api/admin/v1/content/post/${post.id}`,
      { segments: ['post', post.id] },
      auth,
    );
    expect(result.status).toBe(200);
  });
});

/**
 * Restoring an old version is a content edit. It must not be a way to put a
 * page back on the live site without the publish scope, and it must not
 * silently republish a draft whose history contains a published snapshot.
 */
describe('restoring a version', () => {
  it('restores the text without restoring the published state', async () => {
    const entry = await createEntry(
      'page',
      { slug: 'restore-status', title: 'גרסה ראשונה', data: { body: 'טקסט ראשון' } },
      SYSTEM_ACTOR,
    );
    await publishEntry(entry.id, SYSTEM_ACTOR);

    const auth = await asAdmin();
    await callRoute(
      contentRoute.PATCH,
      `${BASE}/api/admin/v1/content/page/${entry.id}`,
      { segments: ['page', entry.id] },
      { ...auth, method: 'PATCH', body: { title: 'גרסה שנייה', data: { body: 'טקסט שני' } } },
    );
    await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page/${entry.id}/unpublish`,
      { segments: ['page', entry.id, 'unpublish'] },
      { ...auth, method: 'POST', body: {} },
    );
    expect((await getEntry(entry.id))?.status).toBe('draft');

    const versions = await listVersions(entry.id);
    expect(versions.length).toBeGreaterThan(0);
    const restored = await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page/${entry.id}/restore`,
      { segments: ['page', entry.id, 'restore'] },
      { ...auth, method: 'POST', body: { version: versions[versions.length - 1]!.version } },
    );

    expect(restored.status).toBe(200);
    const after = await getEntry(entry.id);
    expect(after?.status).toBe('draft');
    expect(after?.data.body).toBe('טקסט ראשון');
  });
});

describe('redirect rules', () => {
  it('refuses a rule that would send visitors to another site', async () => {
    const auth = await asAdmin();
    for (const target of ['//evil.test', '/\\evil.test', 'https://evil.test', 'javascript:alert(1)']) {
      const result = await callRoute(
        redirectsRoute.POST,
        `${BASE}/api/admin/v1/redirects`,
        { id: undefined },
        { ...auth, method: 'POST', body: { fromPath: '/legacy', toPath: target } },
      );
      expect(result.status).toBe(400);
    }
  });

  it('accepts an ordinary internal rule, lists it, and removes it', async () => {
    const auth = await asAdmin();
    const result = await callRoute(
      redirectsRoute.POST,
      `${BASE}/api/admin/v1/redirects`,
      { id: undefined },
      { ...auth, method: 'POST', body: { fromPath: '/legacy', toPath: '/new-home' } },
    );
    expect(result.status).toBe(201);

    const listed = await callRoute(redirectsRoute.GET, `${BASE}/api/admin/v1/redirects`, { id: undefined }, auth);
    expect(listed.status).toBe(200);
    const rule = (listed.body.redirects as Array<{ id: string; fromPath: string; toPath: string }>).find((item) => item.fromPath === '/legacy');
    expect(rule?.toPath).toBe('/new-home');

    const removed = await callRoute(
      redirectsRoute.DELETE,
      `${BASE}/api/admin/v1/redirects/${rule!.id}`,
      { id: [rule!.id] },
      { ...auth, method: 'DELETE' },
    );
    expect(removed.status).toBe(200);
    expect((await listRedirects()).some((item) => item.fromPath === '/legacy')).toBe(false);
  });

  it('refuses every redirect call without a session', async () => {
    expect((await callRoute(redirectsRoute.GET, `${BASE}/api/admin/v1/redirects`, { id: undefined })).status).toBe(401);
    expect((await callRoute(redirectsRoute.POST, `${BASE}/api/admin/v1/redirects`, { id: undefined },
      { method: 'POST', body: { fromPath: '/a', toPath: '/b' } })).status).toBe(401);
  });
});

/**
 * An enquiry action on an id that does not exist used to succeed: a note on
 * it left an orphan row behind. Each action now asks for the enquiry first.
 */
describe('enquiry actions', () => {
  it('answer 404 for an enquiry that does not exist, and write nothing', async () => {
    const auth = await asAdmin();
    const missing = 'sub_missing';
    const url = `${BASE}/api/admin/v1/submissions/${missing}`;
    expect((await callRoute(submissionsRoute.PATCH, url, { segments: [missing] }, { ...auth, method: 'PATCH', body: { status: 'done' } })).status).toBe(404);
    expect((await callRoute(submissionsRoute.POST, `${url}/notes`, { segments: [missing, 'notes'] }, { ...auth, method: 'POST', body: { note: 'x' } })).status).toBe(404);
    expect((await callRoute(submissionsRoute.POST, `${url}/anonymize`, { segments: [missing, 'anonymize'] }, { ...auth, method: 'POST', body: {} })).status).toBe(404);
    expect((await callRoute(submissionsRoute.GET, url, { segments: [missing] }, auth)).status).toBe(404);
  });
});

/**
 * WHICH ADDRESS THE RATE LIMITER BELIEVES.
 *
 * Every limit in the system — login lockout, form submissions, uploads, the
 * share-image renderer — is keyed on this. Believe a header the caller wrote
 * and the limits still appear to work while a single client spreads itself
 * over an unlimited number of buckets and never hits one.
 */
describe('client address', () => {
  async function ipWith(proxies: string, headers: Record<string, string>): Promise<string | null> {
    const previous = process.env.TRUSTED_PROXY_COUNT;
    process.env.TRUSTED_PROXY_COUNT = proxies;
    resetEnvCache();
    try {
      setRequestContext({ headers });
      return await clientIp();
    } finally {
      if (previous === undefined) delete process.env.TRUSTED_PROXY_COUNT;
      else process.env.TRUSTED_PROXY_COUNT = previous;
      resetEnvCache();
    }
  }

  it('takes the entry the trusted proxy wrote, counting from the right', async () => {
    expect(await ipWith('1', { 'x-forwarded-for': '10.0.0.1, 203.0.113.7' })).toBe('203.0.113.7');
    expect(await ipWith('2', { 'x-forwarded-for': '10.0.0.1, 203.0.113.7, 198.51.100.4' })).toBe('203.0.113.7');
  });

  it('ignores every forwarded header when nothing is in front of the app', async () => {
    expect(await ipWith('0', { 'x-forwarded-for': '203.0.113.7' })).toBeNull();
    expect(await ipWith('0', { 'x-real-ip': '203.0.113.7' })).toBeNull();
    expect(await ipWith('0', { 'cf-connecting-ip': '203.0.113.7' })).toBeNull();
  });

  it('refuses an entry that is not an address', async () => {
    expect(await ipWith('1', { 'x-forwarded-for': 'not-an-ip' })).toBeNull();
    expect(await ipWith('1', { 'x-real-ip': 'nonsense' })).toBeNull();
  });

  it('does not run off the end of a chain shorter than the deployment claims', async () => {
    expect(await ipWith('3', { 'x-forwarded-for': '203.0.113.7' })).toBe('203.0.113.7');
  });
});

describe('request bodies have a ceiling', () => {
  it('answers 413 to a JSON body over the limit instead of buffering it', async () => {
    const auth = await asAdmin();
    const huge = { title: 'x', slug: 'huge', data: { body: 'א'.repeat(MAX_JSON_BODY_BYTES) } };
    const result = await callRoute(
      contentRoute.POST,
      `${BASE}/api/admin/v1/content/page`,
      { segments: ['page'] },
      { ...auth, method: 'POST', body: huge },
    );
    expect(result.status).toBe(413);
    expect(await getEntryBySlug('page', 'huge')).toBeNull();
  });
});
