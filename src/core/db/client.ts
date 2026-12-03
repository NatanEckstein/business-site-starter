import 'server-only';
import { createClient, type Client } from '@libsql/client';
import { getTableColumns, sql } from 'drizzle-orm';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { env } from '@core/env';
import { errorSummary } from '@core/util/errors';
import { ADMIN_DDL, PUBLIC_DDL } from './ddl';
import { ADMIN_UPGRADES, applyUpgrades } from './upgrades';
import * as publicSchema from './schema/public';
import * as adminSchema from './schema/admin';

/**
 * THREE CONNECTIONS, TWO DATABASES.
 *
 *   publicRead   → content DB, read-only. Everything the website renders.
 *   publicWrite  → content DB, write. Used only by the publish action.
 *   adminDb      → admin DB. Drafts, submissions, sessions, audit, media.
 *
 * The separation is enforced in layers. In production, by credentials: a
 * read-only Turso token (`env:check` refuses a remote content database without
 * one, or with the write token). For a local `file:` database, by SQLite
 * itself: the read connection runs with `PRAGMA query_only`, so a write is
 * refused by the engine however it is spelled. And in every environment by the
 * guard below, which refuses a write statement on `publicRead` before it is
 * sent – so a bug fails loudly in development instead of succeeding quietly.
 */

/** Statements that change the database, by their first keyword. */
const WRITE_KEYWORD = /^(?:insert|update|delete|drop|alter|create|replace|truncate|pragma|attach|detach|vacuum|reindex|analyze)\b/i;
/** What a `WITH` statement may do after its common table expressions. */
const DATA_CHANGE = /\b(?:insert|update|delete|replace)\b/i;

export class ReadOnlyViolation extends Error {
  constructor(sql: string) {
    super(`ניסיון כתיבה דרך חיבור הקריאה של מסד התוכן נחסם: ${sql.slice(0, 60)}`);
    this.name = 'ReadOnlyViolation';
  }
}

/**
 * Drizzle wraps a driver error in its own, so a caller that wants to know
 * whether a write was refused has to walk the cause chain. This does it.
 */
export function isReadOnlyViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (current instanceof ReadOnlyViolation) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * The statement as SQLite tokenizes it, minus everything that is not a
 * keyword: string literals, quoted names and comments, read left to right in
 * one pass, so a quote inside a comment or a comment marker inside a string
 * cannot shift where the next one starts.
 */
function keywordsOnly(sql: string): string {
  return sql.replace(/'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|`(?:[^`]|``)*(?:`|$)|\[[^\]]*(?:\]|$)|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, ' ');
}

/**
 * True for a statement that could write. Every statement in the text is
 * judged (`executeMultiple` takes several), each by its first keyword, and a
 * `WITH` statement by what follows its expressions.
 */
export function isWriteStatement(sql: string): boolean {
  return keywordsOnly(sql).split(';').some((part) => {
    const head = part.trim();
    if (WRITE_KEYWORD.test(head)) return true;
    return /^with\b/i.test(head) && DATA_CHANGE.test(head);
  });
}

function statementText(statement: unknown): string {
  if (typeof statement === 'string') return statement;
  if (Array.isArray(statement)) return typeof statement[0] === 'string' ? statement[0] : '';
  return (statement as { sql?: string })?.sql ?? '';
}

type Guarded = Pick<Client, 'execute' | 'batch' | 'executeMultiple'>;

/**
 * A client – or a transaction it opened – whose statements are checked before
 * they are sent. `prepare` runs first on every call: for a local file it makes
 * sure the connection in use is in `query_only` mode.
 */
function guardStatements<T extends object>(target: T, prepare: () => Promise<void>): T {
  const check = (statement: unknown) => {
    const sql = statementText(statement);
    if (isWriteStatement(sql)) throw new ReadOnlyViolation(sql);
  };
  return new Proxy(target, {
    get(object, prop, receiver) {
      const value = Reflect.get(object, prop, receiver);
      if (typeof value !== 'function') return value;
      const call = (...args: unknown[]) => (value as (...a: unknown[]) => unknown).apply(object, args);
      if (prop === 'execute' || prop === 'executeMultiple') {
        return async (statement: unknown, ...rest: unknown[]) => {
          check(statement);
          await prepare();
          return call(statement, ...rest);
        };
      }
      if (prop === 'batch' || prop === 'migrate') {
        return async (statements: unknown[], ...rest: unknown[]) => {
          (statements ?? []).forEach(check);
          await prepare();
          return call(statements, ...rest);
        };
      }
      return value.bind(object);
    },
  });
}

/**
 * The read connection. For a `file:` database the libSQL client cannot open
 * the file read-only, so the connection is put in `query_only` mode before its
 * first statement – and again after a transaction or a reconnect, which hand
 * the client a fresh connection.
 */
function guardReadOnly(client: Client, localFile: boolean): Client {
  let armed = !localFile;
  const arm = async () => {
    if (armed) return;
    await client.execute('PRAGMA query_only = 1');
    armed = true;
  };
  const guarded = guardStatements(client, arm);
  return new Proxy(guarded, {
    get(object, prop, receiver) {
      if (prop === 'transaction') {
        return async (...args: unknown[]) => {
          await arm();
          // The transaction keeps the armed connection; the client opens a new one.
          const transaction = await (client.transaction as (...a: unknown[]) => Promise<Guarded & object>)(...args);
          if (localFile) armed = false;
          return guardStatements(transaction, async () => undefined);
        };
      }
      if (prop === 'reconnect') {
        return async () => {
          await client.reconnect();
          if (localFile) armed = false;
        };
      }
      return Reflect.get(object, prop, receiver);
    },
  });
}

/** A local `file:` database needs its directory to exist before first use. */
function ensureLocalDir(url: string): void {
  if (!url.startsWith('file:')) return;
  const filePath = url.slice('file:'.length);
  try {
    mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  } catch {
    /* already there, or read-only FS — the client will report the real error */
  }
}

type PublicDb = LibSQLDatabase<typeof publicSchema>;
type AdminDb = LibSQLDatabase<typeof adminSchema>;

let publicReadClient: Client | null = null;
let publicWriteClient: Client | null = null;
let adminClient: Client | null = null;
let publicReadDb: PublicDb | null = null;
let publicWriteDb: PublicDb | null = null;
let adminDrizzle: AdminDb | null = null;

function makeClient(url: string, authToken?: string): Client {
  ensureLocalDir(url);
  return createClient({ url, authToken: authToken || undefined });
}

export function publicRead(): PublicDb {
  if (!publicReadDb) {
    publicReadClient = guardReadOnly(makeClient(env.CONTENT_DB_URL, env.CONTENT_DB_READ_TOKEN), env.CONTENT_DB_URL.startsWith('file:'));
    publicReadDb = drizzle(publicReadClient, { schema: publicSchema });
  }
  return publicReadDb;
}

export function publicWrite(): PublicDb {
  if (!publicWriteDb) {
    publicWriteClient = makeClient(env.CONTENT_DB_URL, env.CONTENT_DB_WRITE_TOKEN);
    publicWriteDb = drizzle(publicWriteClient, { schema: publicSchema });
  }
  return publicWriteDb;
}

export function adminDb(): AdminDb {
  if (!adminDrizzle) {
    adminClient = makeClient(env.ADMIN_DB_URL, env.ADMIN_DB_AUTH_TOKEN);
    adminDrizzle = drizzle(adminClient, { schema: adminSchema });
  }
  return adminDrizzle;
}

// ── Schema bootstrap ────────────────────────────────────────────────────────

let publicSchemaReady: Promise<void> | null = null;
let adminSchemaReady: Promise<void> | null = null;

async function applyDdl(client: Client, statements: string[]): Promise<void> {
  for (const statement of statements) {
    await client.execute(statement);
  }
}

/** Idempotent. Safe to call on every request; the work happens once. */
export async function ensurePublicSchema(): Promise<void> {
  publicSchemaReady ??= (async () => {
    publicWrite(); // instantiate the write client
    await applyDdl(publicWriteClient!, PUBLIC_DDL);
  })().catch((error) => {
    publicSchemaReady = null;
    throw error;
  });
  return publicSchemaReady;
}

/**
 * The read path's version of `ensurePublicSchema`.
 *
 * Creating the schema needs the write connection, and the public website has no
 * business holding one: the whole point of three connections is that a page
 * render cannot write, whatever a bug downstream tries. A deployed site's
 * schema is created by `npm run db:setup` and kept current by the publish
 * action, so in production this is deliberately a no-op and a missing table is
 * a deployment error rather than something a page render quietly repairs.
 *
 * Outside production the convenience is worth more than the separation: a fresh
 * clone should render before anyone has run a setup script.
 */
export async function ensurePublicReadable(): Promise<void> {
  if (env.isProd) return;
  await ensurePublicSchema();
}

export async function ensureAdminSchema(): Promise<void> {
  adminSchemaReady ??= (async () => {
    adminDb();
    await applyDdl(adminClient!, ADMIN_DDL);
  })().catch((error) => {
    adminSchemaReady = null;
    throw error;
  });
  await adminSchemaReady;
  await upgradeAdminSchema();
}

let adminUpgraded = false;
let adminUpgrading: Promise<void> | null = null;
let adminUpgradeRetryAt = 0;
const UPGRADE_RETRY_MS = 60_000;

/**
 * The additive upgrades after the baseline (`./upgrades`), normally applied by
 * `npm run bootstrap` before the code that needs them is deployed. When that
 * step was skipped this applies them, once per process.
 *
 * A failure here does not fail the request. A write that must not stop —
 * saving an enquiry, above all — can use `insertAcrossUpgrade` to cope with the
 * older shape; the next attempt comes a minute later, and `npm run bootstrap`
 * reports the real error to the operator.
 */
async function upgradeAdminSchema(): Promise<void> {
  if (adminUpgraded || Date.now() < adminUpgradeRetryAt) return;
  adminUpgrading ??= applyUpgrades(adminClient!, ADMIN_UPGRADES)
    .then(() => {
      adminUpgraded = true;
    })
    .catch((error: unknown) => {
      adminUpgradeRetryAt = Date.now() + UPGRADE_RETRY_MS;
      console.error('[db] admin schema upgrade deferred:', errorSummary(error));
    })
    .finally(() => {
      adminUpgrading = null;
    });
  return adminUpgrading;
}

export async function ensureSchemas(): Promise<void> {
  await Promise.all([ensurePublicSchema(), ensureAdminSchema()]);
}

function isMissingColumn(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const message = (current as { message?: unknown }).message;
    if (typeof message === 'string' && /no such column|has no column named/i.test(message)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Insert a row whose newest columns may not exist yet — a database whose
 * upgrade is still pending (`./upgrades`). Drizzle names every column of the
 * table in an insert, so on the older shape the same row is written again
 * without `pendingColumns`. For the rows that must never be lost because of a
 * schema step someone forgot: an enquiry, above all.
 */
export async function insertAcrossUpgrade<T extends SQLiteTable>(
  table: T,
  row: T['$inferInsert'],
  pendingColumns: ReadonlyArray<keyof T['$inferInsert'] & string>,
): Promise<void> {
  try {
    await adminDb().insert(table).values(row as never);
  } catch (error) {
    if (!isMissingColumn(error)) throw error;
    console.error('[db] writing without columns from a pending upgrade:', pendingColumns.join(', '));
    const columns = getTableColumns(table);
    const entries = Object.entries(row as Record<string, unknown>)
      .filter(([key, value]) => value !== undefined && columns[key] && !pendingColumns.includes(key as never));
    await adminDb().run(sql`insert into ${table} (${sql.join(entries.map(([key]) => sql.identifier(columns[key]!.name)), sql`, `)}) values (${sql.join(entries.map(([key, value]) => sql.param(value, columns[key]!)), sql`, `)})`);
  }
}

/** Test helper: drop every cached connection. */
export function resetDbClients(): void {
  publicReadClient?.close?.();
  publicWriteClient?.close?.();
  adminClient?.close?.();
  publicReadClient = publicWriteClient = adminClient = null;
  publicReadDb = publicWriteDb = adminDrizzle = null;
  publicSchemaReady = adminSchemaReady = null;
  adminUpgraded = false;
  adminUpgrading = null;
  adminUpgradeRetryAt = 0;
}

export { publicSchema, adminSchema };
