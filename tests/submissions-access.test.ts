import { beforeAll, describe, expect, it } from 'vitest';
import { callRoute } from './helpers/route-harness';
import { sql } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { sessions } from '@core/db/schema/admin';
import { sha256 } from '@core/security/crypto';
import { issueCsrfToken } from '@core/security/csrf';
import { sessionCookieName } from '@core/auth/policy';
import { issueFormToken, submitForm } from '@core/forms/service';

import * as submissionsRoute from '../src/app/api/admin/v1/submissions/[[...segments]]/route';
import * as exportRoute from '../src/app/api/admin/v1/export/[kind]/route';

/**
 * The admin side of enquiries: every route needs a session, every
 * write a same-origin CSRF token, and anonymisation leaves no copy of the
 * visitor's personal data anywhere in the admin database.
 */

const BASE = 'https://test.example.com';

async function asAdmin(): Promise<{ cookies: Record<string, string>; headers: Record<string, string> }> {
  const secret = `qa-session-${Math.random().toString(36).slice(2)}`;
  const id = sha256(secret);
  const now = new Date();
  await adminDb().insert(sessions).values({
    id, adminEmail: 'owner@example.com', authMethod: 'google', createdAt: now, lastSeenAt: now,
    expiresAt: new Date(now.getTime() + 3_600_000), reauthAt: now, ipHash: null, userAgent: 'qa', revokedAt: null,
  });
  return { cookies: { [sessionCookieName()]: secret }, headers: { 'x-csrf-token': issueCsrfToken(id) } };
}

async function enquiry(name: string, phone: string, email: string): Promise<string> {
  const result = await submitForm('contact', { name, phone, email, message: `הודעה פרטית של ${name}` },
    { formToken: issueFormToken('contact', Date.now() - 10_000), consentRequired: true, landingPage: `/landing-${name}` },
    { ipHash: `iphash-${name}` });
  return result.id!;
}

beforeAll(async () => {
  await ensureSchemas();
});

describe('admin enquiry routes', () => {
  it('holds: no session → 401 on every method; a write without CSRF, or from another site → 403', async () => {
    const id = await enquiry('qa-auth', '050-1112223', 'auth@example.com');
    const url = `${BASE}/api/admin/v1/submissions/${id}`;
    const seg = { segments: [id] };
    for (const [handler, method, body] of [
      [submissionsRoute.GET, 'GET', undefined], [submissionsRoute.POST, 'POST', {}], [submissionsRoute.PATCH, 'PATCH', { status: 'done' }],
      [submissionsRoute.DELETE, 'DELETE', undefined],
    ] as const) {
      expect((await callRoute(handler as never, url, seg, { method, body })).status, method).toBe(401);
    }
    expect((await callRoute(exportRoute.GET as never, `${BASE}/api/admin/v1/export/submissions`, { kind: 'submissions' })).status).toBe(401);

    const auth = await asAdmin();
    const noCsrf = { cookies: auth.cookies };
    expect((await callRoute(submissionsRoute.PATCH as never, url, seg, { method: 'PATCH', body: { status: 'done' }, ...noCsrf })).status).toBe(403);
    expect((await callRoute(submissionsRoute.DELETE as never, url, seg, { method: 'DELETE', ...noCsrf })).status).toBe(403);
    expect((await callRoute(submissionsRoute.POST as never, `${url}/anonymize`, { segments: [id, 'anonymize'] }, { method: 'POST', body: {}, ...noCsrf })).status).toBe(403);
    expect((await callRoute(submissionsRoute.PATCH as never, url, seg, { method: 'PATCH', body: { status: 'done' }, ...auth, origin: 'https://evil.example' })).status).toBe(403);
    expect((await callRoute(exportRoute.GET as never, `${BASE}/api/admin/v1/export/submissions`, { kind: 'submissions' }, { ...auth, headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await callRoute(submissionsRoute.GET as never, url, seg, auth)).status).toBe(200);
  });

  it('holds: anonymising leaves the visitor\'s details in no table of the admin database', async () => {
    const pii = { name: 'ישראלה-פרטית-QA', phone: '052-9876501', email: 'private-qa@example.com' };
    const id = await enquiry(pii.name, pii.phone, pii.email);
    const auth = await asAdmin();
    const url = `${BASE}/api/admin/v1/submissions/${id}`;
    expect((await callRoute(submissionsRoute.POST as never, `${url}/notes`, { segments: [id, 'notes'] }, { method: 'POST', body: { note: `התקשרתי ל-${pii.phone}` }, ...auth })).status).toBe(201);
    expect((await callRoute(submissionsRoute.PATCH as never, url, { segments: [id] }, { method: 'PATCH', body: { status: 'in_progress' }, ...auth })).status).toBe(200);

    const tables = await adminDb().all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
    const scan = async () => {
      const found: string[] = [];
      for (const { name } of tables) {
        const text = JSON.stringify(await adminDb().all(sql.raw(`SELECT * FROM "${name}"`)));
        for (const value of [...Object.values(pii), `landing-${pii.name}`, `iphash-${pii.name}`, 'הודעה פרטית של ישראלה']) {
          if (text.includes(value)) found.push(`${name}: ${value}`);
        }
      }
      return found;
    };
    const before = await scan();
    expect(before.length).toBeGreaterThan(3); // the scan does see personal data where it lives

    expect((await callRoute(submissionsRoute.POST as never, `${url}/anonymize`, { segments: [id, 'anonymize'] }, { method: 'POST', body: {}, ...auth })).status).toBe(200);
    const leaks = await scan();
    expect(leaks).toEqual([]);
  });
});
