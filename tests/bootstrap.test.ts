import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { MIGRATIONS, type Migration } from '../scripts/db/migrations';
import { runMigrations } from '../scripts/db/migration-runner';
import { ADMIN_UPGRADES, applyUpgrades, migrationChecksum, type SchemaUpgrade } from '@core/db/upgrades';
import * as adminSchema from '@core/db/schema/admin';
import * as publicSchema from '@core/db/schema/public';
import { readBootstrapConfig } from '../scripts/db/bootstrap-config';
import { PUBLIC_DDL, ADMIN_DDL } from '@core/db/ddl';
import { assertDeployable, resetEnvCache } from '@core/env';

const dirs: string[] = [];
const clients: Client[] = [];

function database(name: string): Client {
  const dir = mkdtempSync(path.join(tmpdir(), 'bootstrap-test-'));
  dirs.push(dir);
  const client = createClient({ url: `file:${path.join(dir, `${name}.db`)}` });
  clients.push(client);
  return client;
}

afterEach(() => {
  for (const client of clients.splice(0)) client.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('production-safe database bootstrap', () => {
  it('separates schema migration from starter content, and seeds once in the life of a database', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'initialize-test-'));
    dirs.push(dir);
    const publicUrl = `file:${path.join(dir, 'public.db')}`;
    const adminUrl = `file:${path.join(dir, 'admin.db')}`;
    const childEnv: NodeJS.ProcessEnv = { ...process.env, APP_ENV: 'production', NODE_ENV: 'production',
      CONTENT_DB_URL: publicUrl, ADMIN_DB_URL: adminUrl };
    delete childEnv.SESSION_SECRET;
    delete childEnv.BOOTSTRAP_REMOTE_ONLY;
    const run = (script: string, ...args: string[]) => execFileSync(process.execPath,
      ['--conditions=react-server', '--import', 'tsx', `scripts/${script}.ts`, ...args],
      { cwd: process.cwd(), encoding: 'utf8', env: childEnv });

    // Schema only: no content, no settings.
    run('bootstrap');
    const admin = createClient({ url: adminUrl });
    const pub = createClient({ url: publicUrl });
    clients.push(admin, pub);
    expect((await admin.execute('SELECT count(*) AS n FROM entries')).rows[0]?.n).toBe(0);
    expect((await pub.execute('SELECT count(*) AS n FROM entries')).rows[0]?.n).toBe(0);
    expect((await admin.execute("SELECT count(*) AS n FROM settings WHERE key NOT LIKE '\\_\\_%' ESCAPE '\\'")).rows[0]?.n).toBe(0);

    // Starter content and the example site, published to both databases.
    run('db-seed-cli', '--demo');
    const firstCount = Number((await admin.execute('SELECT count(*) AS n FROM entries')).rows[0]?.n);
    expect(firstCount).toBeGreaterThanOrEqual(5);
    expect((await admin.execute("SELECT key FROM settings WHERE key = 'navigation'")).rows).toHaveLength(1);
    expect((await admin.execute("SELECT count(*) AS n FROM entries WHERE type = 'page' AND slug = 'privacy'")).rows[0]?.n).toBe(1);

    // The owner edits the home page and the menu, and deletes the privacy draft outright.
    await admin.execute({ sql: "UPDATE entries SET title = ? WHERE type = 'home'", args: ['כותרת לקוח'] });
    await pub.execute({ sql: "UPDATE entries SET title = ? WHERE type = 'home'", args: ['כותרת לקוח'] });
    const customNavigation = '{"header":[{"label":"תפריט לקוח","href":"/contact"}]}';
    await admin.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'navigation'", args: [customNavigation] });
    await pub.execute({ sql: "UPDATE settings SET value = ? WHERE key = 'navigation'", args: [customNavigation] });
    await admin.execute("DELETE FROM entries WHERE type = 'page' AND slug = 'privacy'");
    await pub.execute("DELETE FROM entries WHERE type = 'page' AND slug = 'privacy'");

    // Running everything again changes nothing the owner did.
    run('db-seed-cli', '--demo');
    run('bootstrap');
    run('db-seed-cli');
    expect(Number((await admin.execute('SELECT count(*) AS n FROM entries')).rows[0]?.n)).toBe(firstCount - 1);
    expect((await admin.execute("SELECT title FROM entries WHERE type = 'home'")).rows[0]?.title).toBe('כותרת לקוח');
    expect((await pub.execute("SELECT title FROM entries WHERE type = 'home'")).rows[0]?.title).toBe('כותרת לקוח');
    expect((await admin.execute("SELECT value FROM settings WHERE key = 'navigation'")).rows[0]?.value).toBe(customNavigation);
    expect((await pub.execute("SELECT value FROM settings WHERE key = 'navigation'")).rows[0]?.value).toBe(customNavigation);
    expect((await admin.execute("SELECT count(*) AS n FROM entries WHERE type = 'page' AND slug = 'privacy'")).rows[0]?.n).toBe(0);
    expect((await pub.execute("SELECT count(*) AS n FROM entries WHERE type = 'page' AND slug = 'privacy'")).rows[0]?.n).toBe(0);
  }, 60_000);

  it('creates both complete schemas and is a no-op on the second run', async () => {
    for (const kind of ['public', 'admin'] as const) {
      const db = database(kind);
      await runMigrations(db, MIGRATIONS[kind], kind);
      const tables = await db.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
      for (const sql of kind === 'public' ? PUBLIC_DDL : ADMIN_DDL) {
        const table = /CREATE TABLE IF NOT EXISTS (\w+)/.exec(sql)?.[1];
        if (table) expect(tables.rows.map((r) => r.name)).toContain(table);
      }
      const before = await db.execute('SELECT * FROM _schema_migrations');
      await runMigrations(db, MIGRATIONS[kind], kind);
      expect((await db.execute('SELECT * FROM _schema_migrations')).rows).toEqual(before.rows);
    }
  });

  it('adopts an old db:setup database without touching client data', async () => {
    const db = database('legacy');
    for (const sql of ADMIN_DDL) await db.execute(sql);
    await db.execute({ sql: 'INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)', args: ['navigation', '{"header":[{"label":"לקוח"}]}', 'owner', 123] });
    await runMigrations(db, MIGRATIONS.admin, 'ניהול');
    expect((await db.execute("SELECT value FROM settings WHERE key = 'navigation'")).rows[0]?.value).toContain('לקוח');
    // The baseline is adopted, and every later upgrade applied on top of it.
    expect((await db.execute('SELECT id FROM _schema_migrations')).rows).toHaveLength(MIGRATIONS.admin.length);
    expect((await db.execute('PRAGMA table_info("submissions")')).rows.map((r) => r.name)).toEqual(expect.arrayContaining(['landing_page', 'submitted_via']));
  });

  it('runs an additive migration once and preserves content', async () => {
    const db = database('upgrade');
    await runMigrations(db, MIGRATIONS.public, 'תוכן');
    await db.execute({ sql: 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)', args: ['business', '{"name":"לקוח"}', 1] });
    const upgrade: Migration = { id: '0002_notes', statements: ['ALTER TABLE settings ADD COLUMN note TEXT DEFAULT \'\''] };
    await runMigrations(db, [...MIGRATIONS.public, upgrade], 'תוכן');
    await runMigrations(db, [...MIGRATIONS.public, upgrade], 'תוכן');
    expect((await db.execute('SELECT id FROM _schema_migrations')).rows).toHaveLength(2);
    expect((await db.execute("SELECT value FROM settings WHERE key = 'business'")).rows[0]?.value).toContain('לקוח');
  });

  it('rolls back a failed migration and never marks it applied', async () => {
    const db = database('failure');
    await runMigrations(db, MIGRATIONS.public, 'תוכן');
    const invalid: Migration = { id: '0002_failure', statements: [
      'ALTER TABLE settings ADD COLUMN temporary TEXT',
      'CREATE INDEX IF NOT EXISTS broken_index ON missing_table (id)',
    ] };
    await expect(runMigrations(db, [...MIGRATIONS.public, invalid], 'תוכן')).rejects.toThrow();
    expect((await db.execute('PRAGMA table_info("settings")')).rows.map((r) => r.name)).not.toContain('temporary');
    expect((await db.execute('SELECT id FROM _schema_migrations')).rows).toHaveLength(1);
  });

  it('rejects a legacy table with missing columns instead of falsely baselining it', async () => {
    const db = database('partial');
    await db.execute('CREATE TABLE settings (key TEXT PRIMARY KEY)');
    await expect(runMigrations(db, MIGRATIONS.public, 'תוכן')).rejects.toThrow(/settings.value/);
    expect((await db.execute('SELECT id FROM _schema_migrations')).rows).toHaveLength(0);
  });

  it('blocks destructive SQL and edits to a released migration', async () => {
    const db = database('unsafe');
    await expect(runMigrations(db, [{ id: '0001_unsafe', statements: ['DELETE FROM settings'] }], 'תוכן')).rejects.toThrow(/SQL/);
    await expect(runMigrations(db, [{ ...MIGRATIONS.public[0]!, statements: ['CREATE TABLE IF NOT EXISTS unrelated (id TEXT)'] }], 'תוכן')).rejects.toThrow(/שונתה/);
    expect((await db.execute("SELECT name FROM sqlite_master WHERE name = '_schema_migrations'")).rows).toHaveLength(0);
  });

  it('accepts only database secrets for bootstrap while full production validation stays strict', () => {
    const saved = { ...process.env };
    try {
      for (const key of Object.keys(process.env)) if (/^(APP_ENV|NODE_ENV|SITE_URL|SESSION_SECRET|ADMIN_EMAILS|GOOGLE_|S3_|CRON_SECRET|CONTENT_DB_|ADMIN_DB_)/.test(key)) delete process.env[key];
      Object.assign(process.env, {
        APP_ENV: 'production',
        CONTENT_DB_URL: 'libsql://public.example.test', CONTENT_DB_WRITE_TOKEN: 'public-secret',
        ADMIN_DB_URL: 'libsql://admin.example.test', ADMIN_DB_AUTH_TOKEN: 'admin-secret',
      });
      expect(readBootstrapConfig().publicToken).toBe('public-secret');
      resetEnvCache();
      expect(() => assertDeployable()).toThrow(/SESSION_SECRET|הפריסה אינה מוכנה/);
    } finally {
      process.env = saved;
      resetEnvCache();
    }
  });

  it('validates the narrow production environment without logging URLs or tokens', () => {
    const output = execFileSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', 'scripts/env-check-bootstrap.ts'], {
      cwd: process.cwd(), encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '', NODE_ENV: 'production',
        APP_ENV: 'production',
        CONTENT_DB_URL: 'libsql://public.example.test', CONTENT_DB_WRITE_TOKEN: 'public-secret',
        ADMIN_DB_URL: 'libsql://admin.example.test', ADMIN_DB_AUTH_TOKEN: 'admin-secret',
      },
    });
    expect(output).toContain('סביבת bootstrap תקינה');
    for (const sensitive of ['public.example.test', 'admin.example.test', 'public-secret', 'admin-secret']) {
      expect(output).not.toContain(sensitive);
    }
  });

  it('rejects SQLite files on a disposable GitHub runner but allows server-local setup', () => {
    const before = { ...process.env };
    try {
      process.env.APP_ENV = 'production';
      process.env.CONTENT_DB_URL = 'file:./.data/public.db';
      process.env.ADMIN_DB_URL = 'file:./.data/admin.db';
      delete process.env.CONTENT_DB_WRITE_TOKEN;
      delete process.env.ADMIN_DB_AUTH_TOKEN;
      process.env.BOOTSTRAP_REMOTE_ONLY = 'true';
      expect(() => readBootstrapConfig()).toThrow(/GitHub Actions/);
      delete process.env.BOOTSTRAP_REMOTE_ONLY;
      expect(readBootstrapConfig().adminUrl).toBe('file:./.data/admin.db');
    } finally {
      process.env = before;
    }
  });
});

/**
 * An upgrade after the baseline is applied by `npm run bootstrap` — and, when
 * the operator skipped that step, by the application itself. Both paths must
 * end in the same database, recorded the same way, in either order.
 */
describe('schema upgrades after the baseline', () => {
  const columns = async (db: Client, table: string) =>
    (await db.execute(`PRAGMA table_info("${table}")`)).rows.map((row) => String(row.name));

  // The mechanism is exercised with an upgrade of its own, independent of the
  // ones the template ships, shaped exactly like a real one: a new column with
  // a default, and an index on it.
  const SAMPLE: readonly SchemaUpgrade[] = [{
    id: '0002_sample_note',
    statements: [
      `ALTER TABLE submissions ADD COLUMN sample_note TEXT NOT NULL DEFAULT ''`,
      `CREATE INDEX IF NOT EXISTS adm_submissions_sample_note_idx ON submissions (sample_note)`,
    ],
  }];
  const WITH_SAMPLE: readonly Migration[] = [...MIGRATIONS.admin, ...SAMPLE];

  it('pins every released upgrade, so an edit after release is refused', () => {
    for (const migration of MIGRATIONS.admin) {
      expect(migration.expectedChecksum, migration.id).toBe(migrationChecksum(migration.statements));
    }
    expect(MIGRATIONS.admin.slice(1).map((m) => m.id)).toEqual(ADMIN_UPGRADES.map((u) => u.id));
  });

  it('lets the application bring a database up to date, and bootstrap then only verifies it', async () => {
    const db = database('runtime-first');
    for (const sql of ADMIN_DDL) await db.execute(sql);
    await db.execute({ sql: 'INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)', args: ['business', '{"name":"לקוח"}', 'owner', 1] });

    await applyUpgrades(db, SAMPLE);
    await applyUpgrades(db, SAMPLE);
    expect(await columns(db, 'submissions')).toContain('sample_note');

    // The baseline-only path (`npm run db:setup`) recognises the recorded upgrade.
    await runMigrations(db, WITH_SAMPLE.slice(0, 1), 'ניהול', WITH_SAMPLE.map((m) => m.id));
    await runMigrations(db, WITH_SAMPLE, 'ניהול');
    const history = (await db.execute('SELECT id, checksum FROM _schema_migrations ORDER BY id')).rows;
    expect(history.map((row) => row.id)).toEqual(WITH_SAMPLE.map((m) => m.id));
    expect(history.find((row) => row.id === SAMPLE[0]!.id)?.checksum).toBe(migrationChecksum(SAMPLE[0]!.statements));
    // An id the code does not know still stops the run: that database is newer than the code.
    await db.execute({ sql: 'INSERT INTO _schema_migrations (id, checksum, applied_at) VALUES (?, ?, ?)', args: ['0099_future', 'x', 'now'] });
    await expect(runMigrations(db, WITH_SAMPLE, 'ניהול')).rejects.toThrow(/גרסה ישנה/);
    expect((await db.execute("SELECT value FROM settings WHERE key = 'business'")).rows[0]?.value).toContain('לקוח');
  });

  it('is a no-op for the application after bootstrap', async () => {
    const db = database('bootstrap-first');
    await runMigrations(db, WITH_SAMPLE, 'ניהול');
    const before = (await db.execute('SELECT * FROM _schema_migrations')).rows;
    expect(before).toHaveLength(WITH_SAMPLE.length);
    await applyUpgrades(db, SAMPLE);
    await applyUpgrades(db, ADMIN_UPGRADES);
    expect((await db.execute('SELECT * FROM _schema_migrations')).rows).toEqual(before);
  });

  it('applies an upgrade whole or not at all, and refuses a column it did not add, as bootstrap does', async () => {
    // A failing statement midway leaves nothing behind.
    const failing = database('failing-upgrade');
    for (const sql of ADMIN_DDL) await failing.execute(sql);
    const broken = { id: '0003_broken', statements: [`ALTER TABLE settings ADD COLUMN extra TEXT NOT NULL DEFAULT ''`, 'CREATE INDEX IF NOT EXISTS broken_idx ON missing_table (id)'] };
    await expect(applyUpgrades(failing, [broken])).rejects.toThrow();
    expect(await columns(failing, 'settings')).not.toContain('extra');
    expect((await failing.execute('SELECT id FROM _schema_migrations')).rows).toHaveLength(0);

    // A column someone added by hand is for a person to look at, on both paths.
    const manual = database('manual-column');
    for (const sql of ADMIN_DDL) await manual.execute(sql);
    await manual.execute(SAMPLE[0]!.statements[0]!);
    await expect(applyUpgrades(manual, SAMPLE)).rejects.toThrow(/בירור ידני/);
    await expect(runMigrations(manual, WITH_SAMPLE, 'ניהול')).rejects.toThrow(/בירור ידני/);
    // The upgrades before it may be applied; the refused one is never recorded.
    expect((await manual.execute({ sql: 'SELECT id FROM _schema_migrations WHERE id = ?', args: [SAMPLE[0]!.id] })).rows).toHaveLength(0);
  });

  it('creates exactly the columns the application schema declares', async () => {
    for (const [kind, schema] of [['public', publicSchema], ['admin', adminSchema]] as const) {
      const db = database(`columns-${kind}`);
      await runMigrations(db, MIGRATIONS[kind], kind);
      const tables = Object.values(schema).filter((value): value is SQLiteTable => is(value, SQLiteTable));
      expect(tables.length).toBeGreaterThan(0);
      for (const table of tables) {
        const name = getTableName(table);
        const declared = Object.values(getTableColumns(table)).map((column) => column.name).sort();
        expect((await columns(db, name)).sort(), `${kind}.${name}`).toEqual(declared);
      }
    }
  });
});
