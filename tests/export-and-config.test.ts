import { beforeAll, describe, expect, it } from 'vitest';
import { callRoute } from './helpers/route-harness';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildContentJson, buildSubmissionsCsv, submissionsCsv, toCsv, type ContentExport } from '@core/export/data';
import { loadEnvFiles } from '../scripts/lib/load-env';
import { adminDb, ensureSchemas } from '@core/db/client';
import { createEntry, publishEntry, SYSTEM_ACTOR } from '@core/content/entries';
import { uploadMedia } from '@core/media/service';
import { diagnoseEnvironment, env, resetEnvCache, ENV_VARS } from '@core/env';
import { envStatus } from '@core/util/health';
import { PUBLIC_DDL, ADMIN_DDL } from '@core/db/ddl';
import { ADMIN_UPGRADES } from '@core/db/upgrades';
import { publicSchema } from '@core/db/schema/public';
import { adminSchema, sessions, submissions, type SubmissionRow } from '@core/db/schema/admin';
import { newId, sha256 } from '@core/security/crypto';
import { issueCsrfToken } from '@core/security/csrf';
import { sessionCookieName } from '@core/auth/policy';
import * as exportRoute from '../src/app/api/admin/v1/export/[kind]/route';

beforeAll(async () => {
  await ensureSchemas();
});

/**
 * The export is the owner's guarantee that the data is theirs. If it is
 * corrupt, unreadable or leaks a secret, the promise is broken.
 */
describe('CSV writer', () => {
  it('quotes, escapes and neutralises formula injection', () => {
    const csv = toCsv(['a', 'b'], [['=cmd|calc', 'say "hi"'], ['+1', '-2'], ['@SUM(A1)', '\tx']]);
    expect(csv.startsWith('\uFEFF')).toBe(true); // BOM, so Excel reads Hebrew
    expect(csv).toContain('"\'=cmd|calc"');
    expect(csv).toContain('"say ""hi"""');
    expect(csv).toContain('"\'+1"');
    expect(csv).toContain('"\'-2"');
    expect(csv).toContain('"\'@SUM(A1)"');
    expect(csv.split('\r\n')).toHaveLength(4);
  });
});

function submissionRow(data: Record<string, unknown>, extra: Partial<SubmissionRow> = {}): SubmissionRow {
  const now = new Date('2026-05-01T10:00:00.000Z');
  return {
    id: newId('sub'), formKey: 'contact', data: JSON.stringify(data), status: 'new', displayName: String(data.name ?? ''),
    contact: '', landingPage: '/contact', submittedVia: 'script', consentMarketing: false, ipHash: null, dedupeHash: null,
    spamScore: 0, createdAt: now, updatedAt: now, deletedAt: null, ...extra,
  };
}

describe('enquiries as CSV', () => {
  it('heads every column in Hebrew, with the form\'s own labels, and reads every value as a person would', () => {
    const csv = submissionsCsv([
      submissionRow({ name: 'דנה', phone: '050-1234567', topic: 'quote', message: 'שורה אחת\nשורה שתיים' }, { status: 'in_progress', consentMarketing: true }),
    ]);
    const [header, line] = csv.replace('\uFEFF', '').split('\r\n');
    expect(header).toBe('"מזהה","טופס","תאריך","סטטוס","שם","פרטי קשר","נשלח מהעמוד","אישור דיוור","שם","טלפון","הנושא","איך נוכל לעזור?"');
    expect(line).toContain('"טופס יצירת קשר"');
    expect(line).toContain('"בטיפול"');
    expect(line).toContain('"בקשת הצעת מחיר"');
    expect(line).toContain('"שורה אחת\nשורה שתיים"');
    expect(line).toContain('"/contact","כן"');
    expect(line).not.toContain('"quote"');
  });

  it('cannot carry a formula from an enquiry onto the owner\'s computer', () => {
    const csv = submissionsCsv([submissionRow({ name: '=HYPERLINK("https://evil.test","x")', message: '+SUM(1,1)' })]);
    expect(csv).toContain('"\'=HYPERLINK(""https://evil.test"",""x"")"');
    expect(csv).toContain('"\'+SUM(1,1)"');
    expect(csv).not.toMatch(/(^|,)"[=+@-]/m);
  });

  it('keeps a value whose field the form no longer has, under its stored name', () => {
    const csv = submissionsCsv([submissionRow({ name: 'א', retired: 'ערך ישן' })]);
    expect(csv.split('\r\n')[0]).toContain('"retired"');
    expect(csv).toContain('"ערך ישן"');
  });

  it('exports every enquiry still in the inbox, and none that was deleted', async () => {
    const kept = submissionRow({ name: 'נשאר בתיבה' });
    const deleted = submissionRow({ name: 'נמחק מהתיבה' }, { deletedAt: new Date() });
    await adminDb().insert(submissions).values([kept, deleted]);
    const { filename, body, rows } = await buildSubmissionsCsv();
    expect(filename).toMatch(/^submissions-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(body).toContain('נשאר בתיבה');
    expect(body).not.toContain('נמחק מהתיבה');
    expect(rows).toBeGreaterThanOrEqual(1);
  });
});

describe('content as JSON', () => {
  it('holds the settings and every entry with its status — drafts included — and never a secret', async () => {
    const published = await createEntry('post', { slug: 'export-me', title: 'כתבה לייצוא', data: { excerpt: 'תקציר', body: 'גוף' } }, SYSTEM_ACTOR);
    await publishEntry(published.id, SYSTEM_ACTOR);
    const draft = await createEntry('post', { slug: 'export-draft', title: 'טיוטה לייצוא', data: { excerpt: 'תקציר', body: 'גוף' } }, SYSTEM_ACTOR);

    const { filename, body } = await buildContentJson();
    expect(filename).toMatch(/^content-\d{4}-\d{2}-\d{2}\.json$/);
    const parsed = JSON.parse(body) as ContentExport;
    expect(parsed.format).toBe('business-site-starter/content');
    expect(parsed.version).toBe(1);
    expect((parsed.settings as { business: { name: string } }).business.name).toBeTruthy();
    expect(parsed.contentTypes.map((type) => type.name)).toEqual(expect.arrayContaining(['home', 'page', 'service', 'post', 'category', 'contact']));
    const posts = parsed.entries.post!;
    expect(posts.find((entry) => entry.id === published.id)?.status).toBe('published');
    expect(posts.find((entry) => entry.id === draft.id)?.status).toBe('draft');

    expect(body).not.toContain(process.env.SESSION_SECRET!);
    expect(body).not.toMatch(/scrypt:|sk_[A-Za-z0-9_-]{20,}|authToken|SESSION_SECRET/);
  });

  it('lists public media with its address, and leaves private uploads out', async () => {
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001'
      + '0d0a2db40000000049454e44ae426082',
      'hex',
    );
    const open = await uploadMedia({ buffer: png, originalName: 'cover.png', declaredMime: 'image/png', alt: 'כריכה' }, SYSTEM_ACTOR);
    const internal = await uploadMedia({ buffer: png, originalName: 'internal.png', declaredMime: 'image/png', visibility: 'private' }, SYSTEM_ACTOR);
    if (!open.ok || !internal.ok) throw new Error('upload failed');
    const parsed = JSON.parse((await buildContentJson()).body) as ContentExport;
    expect(parsed.media.find((item) => item.id === open.item.id)).toMatchObject({ alt: 'כריכה', decorative: false, mimeType: 'image/png' });
    expect(parsed.media.find((item) => item.id === open.item.id)?.url).toBeTruthy();
    expect(parsed.media.some((item) => item.id === internal.item.id)).toBe(false);
  });

  /**
   * The list readers page at 200 rows. An export that stopped there would hand
   * the owner a partial copy of their own content and say nothing about it.
   */
  it('exports every entry, not just the first page', async () => {
    const count = 205;
    for (let i = 0; i < count; i += 1) {
      await createEntry('post', { slug: `paged-${i}`, title: `כתבה ${i}`, data: { excerpt: 'תקציר', body: 'גוף' } }, SYSTEM_ACTOR);
    }
    const parsed = JSON.parse((await buildContentJson()).body) as ContentExport;
    expect(parsed.entries.post!.length).toBeGreaterThanOrEqual(count);
    expect(parsed.entries.post!.some((row) => row.slug === `paged-${count - 1}`)).toBe(true);
    expect(parsed.contentTypes.find((type) => type.name === 'post')?.count).toBe(parsed.entries.post!.length);
  });
});

describe('the export downloads', () => {
  const BASE = 'https://test.example.com';

  async function asAdmin() {
    const secret = `export-session-${Math.random().toString(36).slice(2)}`;
    const id = sha256(secret);
    const now = new Date();
    await adminDb().insert(sessions).values({
      id, adminEmail: 'owner@example.com', authMethod: 'google', createdAt: now, lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 3_600_000), reauthAt: now, ipHash: null, userAgent: 'test', revokedAt: null,
    });
    return { cookies: { [sessionCookieName()]: secret }, headers: { 'x-csrf-token': issueCsrfToken(id) } };
  }

  it('are only for a signed-in admin', async () => {
    for (const kind of ['submissions', 'content']) {
      const result = await callRoute(exportRoute.GET, `${BASE}/api/admin/v1/export/${kind}`, { kind });
      expect(result.status, kind).toBe(401);
      expect(JSON.stringify(result.body)).not.toContain('נשאר בתיבה');
    }
  });

  it('hand over CSV and JSON as files, never cached', async () => {
    const auth = await asAdmin();
    const csv = await callRoute(exportRoute.GET, `${BASE}/api/admin/v1/export/submissions`, { kind: 'submissions' }, auth);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(csv.headers['content-disposition']).toMatch(/^attachment; filename="submissions-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(csv.headers['cache-control']).toBe('no-store');
    expect(String(csv.body.raw)).toContain('מזהה');

    const json = await callRoute(exportRoute.GET, `${BASE}/api/admin/v1/export/content`, { kind: 'content' }, auth);
    expect(json.status).toBe(200);
    expect(json.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(json.headers['content-disposition']).toMatch(/^attachment; filename="content-/);
    expect(json.body.format).toBe('business-site-starter/content');

    const unknown = await callRoute(exportRoute.GET, `${BASE}/api/admin/v1/export/static`, { kind: 'static' }, auth);
    expect(unknown.status).toBe(404);
  });

  it('has no half-built endpoints', () => {
    expect(Object.keys(exportRoute).filter((name) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(name))).toEqual(['GET']);
  });
});

describe('environment validation', () => {
  it('parses the test environment without problems', () => {
    expect(env.APP_ENV).toBe('development');
    expect(env.adminEmails).toEqual(['owner@example.com', 'second@example.com']);
    expect(env.problems.filter((problem) => problem.level === 'error')).toHaveLength(0);
  });

  it('repairs a value pasted with quotes or as NAME=value', async () => {
    const { sanitizeEnvValue } = await import('@core/env');
    expect(sanitizeEnvValue('"abc"')).toBe('abc');
    expect(sanitizeEnvValue("'abc'  ")).toBe('abc');
    expect(sanitizeEnvValue('SITE_URL=https://x.test', 'SITE_URL')).toBe('https://x.test');
    expect(sanitizeEnvValue(undefined)).toBe('');
  });

  it('reports each production requirement that is missing', () => {
    const previous = { ...process.env };
    try {
      process.env.APP_ENV = 'production';
      process.env.SITE_URL = 'http://insecure.test';
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.S3_ENDPOINT;
      resetEnvCache();

      const names = env.problems.filter((problem) => problem.level === 'error').map((problem) => problem.name);
      expect(names).toContain('GOOGLE_CLIENT_ID');
      expect(names).toContain('S3_ENDPOINT');
      expect(names).toContain('SITE_URL');
      // Without the scheduled job nothing is ever deleted — no retention at all.
      expect(names).toContain('CRON_SECRET');
    } finally {
      Object.assign(process.env, previous);
      resetEnvCache();
    }
  });

  it('refuses to start in production with the development session secret', () => {
    const previous = { ...process.env };
    try {
      process.env.APP_ENV = 'production';
      process.env.SESSION_SECRET = 'development-only-session-secret-change-me!!';
      resetEnvCache();
      expect(() => env.isProd).toThrow(/SESSION_SECRET/);
    } finally {
      Object.assign(process.env, previous);
      resetEnvCache();
    }
  });

  it('refuses the development session secret on a preview deployment too', () => {
    // A preview is on the internet and has password sign-in; the default key
    // is published in this repository.
    const previous = { ...process.env };
    try {
      process.env.APP_ENV = 'preview';
      delete process.env.SESSION_SECRET;
      resetEnvCache();
      expect(() => env.isPreview).toThrow(/SESSION_SECRET/);
      const report = diagnoseEnvironment();
      expect(report.problems.some((problem) => problem.level === 'error' && problem.name === 'SESSION_SECRET')).toBe(true);
      // Development keeps working with no configuration at all.
      process.env.APP_ENV = 'development';
      resetEnvCache();
      expect(env.isDev).toBe(true);
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
      Object.assign(process.env, previous);
      resetEnvCache();
    }
  });

  it('says so when APP_ENV disagrees with the deployment Vercel says this is', () => {
    const previous = { ...process.env };
    try {
      process.env.APP_ENV = 'preview';
      process.env.VERCEL_ENV = 'production';
      resetEnvCache();
      expect(diagnoseEnvironment().problems.some((problem) => problem.name === 'APP_ENV' && /Production/.test(problem.message))).toBe(true);

      process.env.VERCEL_ENV = 'preview';
      resetEnvCache();
      expect(diagnoseEnvironment().problems.some((problem) => problem.name === 'APP_ENV')).toBe(false);

      process.env.APP_ENV = 'production';
      resetEnvCache();
      expect(diagnoseEnvironment().problems.some((problem) => problem.name === 'APP_ENV' && /Preview/.test(problem.message))).toBe(true);
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
      Object.assign(process.env, previous);
      resetEnvCache();
    }
  });

  it('treats a production runtime that forgot APP_ENV as production', () => {
    const previous = { ...process.env };
    try {
      delete process.env.APP_ENV;
      (process.env as Record<string, string>).NODE_ENV = 'production';
      resetEnvCache();
      expect(env.isProd).toBe(true);
      expect(env.passwordLoginEnabled).toBe(false);
    } finally {
      Object.assign(process.env, previous);
      resetEnvCache();
    }
  });

  it('never lets rate limiting be switched off in production', () => {
    const previous = { ...process.env };
    try {
      process.env.APP_ENV = 'production';
      process.env.DISABLE_RATE_LIMIT = 'true';
      resetEnvCache();
      expect(env.DISABLE_RATE_LIMIT).toBe(false);
    } finally {
      Object.assign(process.env, previous);
      resetEnvCache();
    }
  });

  /**
   * A malformed value is never "probably fine": it is reported, by name and
   * without its value, and not used. Where a safe fallback exists the site
   * keeps running on it — a bad optional value must not take the public site
   * down — and the deploy gate still fails on the error. Where none exists the
   * process refuses to start.
   */
  it('reports a malformed value instead of guessing, and refuses to start without a safe fallback', () => {
    const previous = { SITE_URL: process.env.SITE_URL, APP_ENV: process.env.APP_ENV };
    try {
      process.env.SITE_URL = 'not-a-url';
      resetEnvCache();
      expect(env.SITE_URL).not.toBe('not-a-url');
      const problem = env.problems.find((item) => item.name === 'SITE_URL');
      expect(problem?.level).toBe('error');
      expect(problem?.message).not.toContain('not-a-url');

      process.env.APP_ENV = 'staging';
      resetEnvCache();
      expect(() => env.APP_ENV).toThrow(/תצורת הסביבה/);
    } finally {
      process.env.SITE_URL = previous.SITE_URL;
      process.env.APP_ENV = previous.APP_ENV;
      resetEnvCache();
    }
  });

  /**
   * Database addresses and tokens are read on the server only. Next copies two
   * things into the browser bundle: variables named `NEXT_PUBLIC_*` and the
   * `env` key of next.config. Neither may ever carry a database variable.
   */
  it('keeps every database address and token off the browser', () => {
    const database = ENV_VARS.filter((meta) => meta.group === 'database').map((meta) => meta.name);
    expect(database.sort()).toEqual(['ADMIN_DB_AUTH_TOKEN', 'ADMIN_DB_URL', 'CONTENT_DB_READ_TOKEN', 'CONTENT_DB_URL', 'CONTENT_DB_WRITE_TOKEN']);
    for (const meta of ENV_VARS) expect(meta.name).not.toMatch(/^NEXT_PUBLIC_/);
    for (const name of ['CONTENT_DB_READ_TOKEN', 'CONTENT_DB_WRITE_TOKEN', 'ADMIN_DB_AUTH_TOKEN']) {
      expect(ENV_VARS.find((meta) => meta.name === name)?.secret, `${name} must be secret`).toBe(true);
    }
    expect(readFileSync('next.config.mjs', 'utf8')).not.toMatch(/^\s*env\s*:/m);
  });

  it('documents every variable it validates', async () => {
    const { envSchema } = await import('@core/env/schema');
    const documented = new Set(ENV_VARS.map((meta) => meta.name));
    for (const key of Object.keys(envSchema.shape)) {
      if (key === 'NODE_ENV') continue; // set by the runtime, not by a person
      expect(documented.has(key), `${key} is validated but not documented`).toBe(true);
    }
  });

  /**
   * A secret is reported by presence and length only. It used to carry an
   * 8-character SHA-256 fingerprint too — 32 bits of an unkeyed hash, enough
   * for whoever can read the report to confirm a guessed secret offline.
   */
  it('reports presence and length without ever exposing a value', () => {
    const report = envStatus();
    const secret = report.find((item) => item.name === 'SESSION_SECRET');
    expect(secret?.status).toBe('ok');
    expect(secret?.length).toBe(process.env.SESSION_SECRET!.length);
    expect(secret?.fingerprint).toBeUndefined();
    for (const item of report.filter((entry) => entry.secret)) expect(item.fingerprint).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain(process.env.SESSION_SECRET);
  });
});

/** The DDL and the query builder must describe the same database. */
describe('schema consistency', () => {
  it('creates every table the public schema declares', () => {
    const ddl = PUBLIC_DDL.join('\n');
    for (const table of Object.keys(publicSchema)) {
      const sqlName = table.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      expect(ddl, `public table ${sqlName}`).toContain(`CREATE TABLE IF NOT EXISTS ${sqlName}`);
    }
  });

  it('creates every table the admin schema declares', () => {
    // The frozen baseline, then the upgrades after it: the path every database takes.
    const ddl = [...ADMIN_DDL, ...ADMIN_UPGRADES.flatMap((upgrade) => upgrade.statements)].join('\n');
    for (const table of Object.keys(adminSchema)) {
      const sqlName = table.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      expect(ddl, `admin table ${sqlName}`).toContain(`CREATE TABLE IF NOT EXISTS ${sqlName}`);
    }
  });
});

/**
 * Next reads `.env` and `.env.local` for the app; a script run through tsx does
 * not. Without a loader every script quietly fell back to the development
 * defaults — `npm run env:check` reported a fully configured machine as empty,
 * and `npm run db:setup` created a local SQLite file instead of touching the
 * database the operator had configured, without saying so.
 */
describe('script environment loading', () => {
  function inTempDir(files: Record<string, string>, run: () => void): void {
    const dir = mkdtempSync(path.join(tmpdir(), 'env-load-'));
    const cwd = process.cwd();
    for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
    process.chdir(dir);
    try {
      run();
    } finally {
      process.chdir(cwd);
    }
  }

  it('reads .env.local, and lets it win over .env', () => {
    const keys = ['ENV_LOAD_ONLY_BASE', 'ENV_LOAD_OVERRIDDEN', 'ENV_LOAD_ONLY_LOCAL'];
    for (const key of keys) delete process.env[key];

    inTempDir(
      {
        '.env': 'ENV_LOAD_ONLY_BASE=base\nENV_LOAD_OVERRIDDEN=from-base\n',
        '.env.local': 'ENV_LOAD_OVERRIDDEN=from-local\nENV_LOAD_ONLY_LOCAL=local\n',
      },
      () => {
        expect(loadEnvFiles()).toEqual(['.env', '.env.local']);
      },
    );

    expect(process.env.ENV_LOAD_ONLY_BASE).toBe('base');
    expect(process.env.ENV_LOAD_OVERRIDDEN).toBe('from-local');
    expect(process.env.ENV_LOAD_ONLY_LOCAL).toBe('local');
    for (const key of keys) delete process.env[key];
  });

  it('never overwrites a real environment variable, so CI stays authoritative', () => {
    process.env.ENV_LOAD_FROM_SHELL = 'shell-wins';
    inTempDir({ '.env.local': 'ENV_LOAD_FROM_SHELL=file-loses\n' }, () => {
      loadEnvFiles();
    });
    expect(process.env.ENV_LOAD_FROM_SHELL).toBe('shell-wins');
    delete process.env.ENV_LOAD_FROM_SHELL;
  });

  it('ignores comments, blanks and malformed lines, and strips quotes', () => {
    const keys = ['ENV_LOAD_QUOTED', 'ENV_LOAD_SINGLE', 'ENV_LOAD_WITH_EQUALS'];
    for (const key of keys) delete process.env[key];

    inTempDir(
      {
        '.env.local': [
          '# a comment',
          '',
          'not-a-pair',
          '2INVALID=nope',
          'ENV_LOAD_QUOTED="double"',
          "ENV_LOAD_SINGLE='single'",
          'ENV_LOAD_WITH_EQUALS=a=b=c',
        ].join('\n'),
      },
      () => {
        loadEnvFiles();
      },
    );

    expect(process.env.ENV_LOAD_QUOTED).toBe('double');
    expect(process.env.ENV_LOAD_SINGLE).toBe('single');
    expect(process.env.ENV_LOAD_WITH_EQUALS).toBe('a=b=c');
    expect(process.env['2INVALID']).toBeUndefined();
    for (const key of keys) delete process.env[key];
  });

  it('is loaded by every script that reads the environment', () => {
    // Every entry point in scripts/ — found, not listed, so a new one is held to it too.
    const scripts = readdirSync('scripts').filter((name) => name.endsWith('.ts'));
    // Reads it directly, or through a module that does (the environment, the
    // database, the services built on them). A pure helper such as the
    // migration-pin printer reads nothing.
    const reads = /process\.env|core\/(env|security|content|forms|media|db\/client)\b|from '\.\/db\/|from '\.\/db-seed'/;
    const reading = scripts.filter((name) => reads.test(readFileSync(`scripts/${name}`, 'utf8')));
    expect(reading).toEqual(expect.arrayContaining(['env-check.ts', 'bootstrap.ts', 'setup.ts', 'site-check.ts', 'hash-password.ts']));
    for (const name of reading) {
      expect(readFileSync(`scripts/${name}`, 'utf8'), `scripts/${name} does not load .env`).toContain("import './lib/load-env'");
    }
  });
});
