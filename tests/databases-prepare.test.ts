import { afterAll, describe, expect, it, vi } from 'vitest';
// First: it fakes the request context `next/headers` reads.
import { callRoute } from './helpers/route-harness';
import { createClient } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { adminDb, ensureSchemas, resetDbClients } from '@core/db/client';
import { auditLog, sessions } from '@core/db/schema/admin';
import { databaseReadiness, prepareDatabases } from '@core/db/prepare';
import { sha256 } from '@core/security/crypto';
import { issueCsrfToken } from '@core/security/csrf';
import { sessionCookieName } from '@core/auth/policy';
import { resetEnvCache } from '@core/env';
import { desc, eq } from 'drizzle-orm';
import * as databasesRoute from '../src/app/api/admin/v1/system/databases/route';
import { countPublished, getPublished, listPublished } from '@core/content/entries';

/**
 * PREPARING THE DATABASES FROM THE ADMIN (`src/core/db/prepare.ts`).
 *
 * The button does what `npm run bootstrap` and `npm run db:seed` do, so a site
 * can be set up from a browser. What these tests pin: it reads before it
 * writes; it adopts only the databases the site itself runs on, never a pair
 * stamped for another environment; it loads the starter content once; schema
 * upgrades a later version brings are applied by the same button; and only a
 * person signed in to the admin, with the page's CSRF token, can press it.
 *
 * The starter content is replaced by a small declaration of the reference
 * site's own `page` type, so the test means the same for every site.
 */
vi.mock('../src/site/content', async () => {
  const { defineContent } = await import('@core/content/sync/declare');
  return {
    siteContent: defineContent({
      entries: { page: [{ slug: 'welcome', title: 'ברוכים הבאים', data: { body: 'עמוד ראשון.' } }] },
    }),
    demoContent: null,
  };
});

const original = { ...process.env };
const dirs: string[] = [];

/** A fresh pair of databases for the given environment, as a deployment would see them. */
function freshSite(environment: 'preview' | 'production'): { publicUrl: string; adminUrl: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'prepare-test-'));
  dirs.push(dir);
  const urls = { publicUrl: `file:${path.join(dir, 'public.db')}`, adminUrl: `file:${path.join(dir, 'admin.db')}` };
  pointAt(environment, urls);
  return urls;
}

function pointAt(environment: 'preview' | 'production', urls: { publicUrl: string; adminUrl: string }): void {
  const vars = process.env as Record<string, string | undefined>;
  vars.APP_ENV = environment;
  vars.CONTENT_DB_URL = urls.publicUrl;
  vars.ADMIN_DB_URL = urls.adminUrl;
  resetEnvCache();
  resetDbClients();
}

async function stampOf(url: string): Promise<string | undefined> {
  const client = createClient({ url });
  try {
    const rows = await client.execute("SELECT value FROM _deployment WHERE key = 'environment'");
    return rows.rows[0]?.value as string | undefined;
  } catch {
    return undefined;
  } finally {
    client.close();
  }
}

async function entryCount(): Promise<number> {
  const rows = await adminDb().all<{ n: number }>(`SELECT count(*) AS n FROM entries` as never);
  return Number(rows[0]?.n ?? 0);
}

afterAll(() => {
  resetDbClients();
  for (const key of ['APP_ENV', 'CONTENT_DB_URL', 'ADMIN_DB_URL'] as const) {
    (process.env as Record<string, string | undefined>)[key] = original[key];
  }
  resetEnvCache();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('preparing the databases from the admin', () => {
  it('sets up a new pair: stamps both, applies the schema, loads the starter content once', async () => {
    const urls = freshSite('preview');
    const before = await databaseReadiness();
    expect(before.state).toBe('setup');
    expect(before.environment).toBe('preview');
    expect(before.steps.join('\n')).toMatch(/לסמן את שני המסדים/);
    expect(before.steps.join('\n')).toMatch(/תוכן ההתחלה/);

    const outcome = await prepareDatabases('preview');
    expect(outcome.ok).toBe(true);
    expect(await stampOf(urls.publicUrl)).toBe('preview');
    expect(await stampOf(urls.adminUrl)).toBe('preview');
    expect(await entryCount()).toBe(1);
    expect((await databaseReadiness()).state).toBe('ready');

    // Pressed again: nothing to do, nothing loaded twice.
    expect((await prepareDatabases('preview')).ok).toBe(true);
    expect(await entryCount()).toBe(1);
    // What it reports is safe to show: no URL, no file path.
    expect(outcome.lines.join('\n')).not.toMatch(/file:|libsql:|prepare-test-/);
  });

  it('adopts the tables the site created by itself before the button was pressed', async () => {
    const urls = freshSite('production');
    // The first sign-in, the System screen: the site creates its own tables.
    await ensureSchemas();
    const before = await databaseReadiness();
    expect(before.state).toBe('setup');
    expect((await prepareDatabases('production')).ok).toBe(true);
    expect(await stampOf(urls.publicUrl)).toBe('production');
    expect(await stampOf(urls.adminUrl)).toBe('production');
    expect((await databaseReadiness()).state).toBe('ready');
  });

  it('never adopts databases stamped for another environment, and writes nothing then', async () => {
    const urls = freshSite('preview');
    expect((await prepareDatabases('preview')).ok).toBe(true);
    // The same databases, reached from a production deployment by mistake.
    pointAt('production', urls);
    const readiness = await databaseReadiness();
    expect(readiness.state).toBe('problem');
    expect(readiness.problems.join('\n')).toMatch(/שייך לסביבת preview/);
    const outcome = await prepareDatabases('production');
    expect(outcome.ok).toBe(false);
    expect(await stampOf(urls.publicUrl)).toBe('preview');
  });

  it('writes nothing when the environment the page showed is not the site\'s', async () => {
    const urls = freshSite('production');
    const outcome = await prepareDatabases('preview');
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/רעננו את הדף/);
    expect(await stampOf(urls.publicUrl)).toBeUndefined();
  });

  it('applies a schema upgrade that a later version of the code brought', async () => {
    const urls = freshSite('preview');
    expect((await prepareDatabases('preview')).ok).toBe(true);
    // As if the admin database was set up by a version of the code before this
    // upgrade: without its column and without its record.
    const admin = createClient({ url: urls.adminUrl });
    await admin.execute('ALTER TABLE media DROP COLUMN decorative');
    await admin.execute("DELETE FROM _schema_migrations WHERE id = '0002_media_decorative'");
    admin.close();
    resetDbClients();
    const readiness = await databaseReadiness();
    expect(readiness.state).toBe('setup');
    expect(readiness.steps.join('\n')).toMatch(/להשלים את מבנה מסד הניהול/);
    expect((await prepareDatabases('preview')).ok).toBe(true);
    expect((await databaseReadiness()).state).toBe('ready');
  });
});

describe('the public site before the databases are prepared', () => {
  it('reads a content database with no tables yet as empty, so the home page shows its empty state instead of failing', async () => {
    freshSite('production');
    expect(await getPublished('page', 'welcome')).toBeNull();
    expect(await countPublished('page')).toBe(0);
    expect(await listPublished('page')).toEqual([]);
    // Prepared and published, the same reads find the entry.
    expect((await prepareDatabases('production')).ok).toBe(true);
    expect((await getPublished('page', 'welcome'))?.title).toBe('ברוכים הבאים');
  });
});

describe('the databases route', () => {
  const url = 'https://test.example.com/api/admin/v1/system/databases';

  async function asAdmin(): Promise<{ cookies: Record<string, string>; headers: Record<string, string> }> {
    await ensureSchemas();
    const secret = `session-secret-${Math.random().toString(36).slice(2)}`;
    const id = sha256(secret);
    const now = new Date();
    await adminDb().insert(sessions).values({
      id, adminEmail: 'owner@example.com', authMethod: 'google', createdAt: now, lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 3_600_000), reauthAt: now, ipHash: null, userAgent: 'test', revokedAt: null,
    });
    return { cookies: { [sessionCookieName()]: secret }, headers: { 'x-csrf-token': issueCsrfToken(id) } };
  }

  it('shows where the databases stand to a signed-in admin only', async () => {
    freshSite('preview');
    const admin = await asAdmin();
    const result = await callRoute(databasesRoute.GET as never, url, {}, admin);
    expect(result.status).toBe(200);
    expect((result.body.databases as { state: string }).state).toBe('setup');
    expect((await callRoute(databasesRoute.GET as never, url, {})).status).toBe(401);
  });

  it('prepares them for a person in the admin, audited, and never without a session and its CSRF token', async () => {
    const urls = freshSite('preview');
    const admin = await asAdmin();
    expect((await callRoute(databasesRoute.POST as never, url, {}, { method: 'POST', body: { environment: 'preview' } })).status).toBe(401);
    expect((await callRoute(databasesRoute.POST as never, url, {}, { method: 'POST', body: { environment: 'preview' }, cookies: admin.cookies })).status).toBe(403);
    expect(await stampOf(urls.publicUrl)).toBeUndefined();

    const result = await callRoute(databasesRoute.POST as never, url, {}, { method: 'POST', body: { environment: 'preview' }, ...admin });
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(await stampOf(urls.publicUrl)).toBe('preview');
    const [entry] = await adminDb().select().from(auditLog).where(eq(auditLog.action, 'databases.prepare')).orderBy(desc(auditLog.createdAt)).limit(1);
    expect(entry).toMatchObject({ actorId: expect.any(String), success: true });
  });
});
