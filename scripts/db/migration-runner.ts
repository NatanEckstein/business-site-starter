import type { Client, Transaction } from '@libsql/client';
import { MIGRATION_HISTORY_DDL as HISTORY_DDL, migrationChecksum as checksum } from '../../src/core/db/upgrades';
import type { Migration } from './migrations';

type Executor = Pick<Client, 'execute'> | Pick<Transaction, 'execute'>;

// The history table and checksum are shared with the application, which
// records an upgrade it had to apply itself (`src/core/db/upgrades.ts`), so a
// later bootstrap finds it done instead of tripping over its columns.

function safeSql(sql: string): void {
  const statement = sql.trim();
  if (statement.includes(';') || !/^(?:CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS |ALTER TABLE [a-z_][a-z_0-9]* ADD COLUMN )/i.test(statement)) {
    throw new Error('מיגרציה מכילה SQL שלא אושר ל-bootstrap בטוח; יש ליצור מסלול ידני נפרד');
  }
}

function names(sql: string): { type: 'table' | 'index'; name: string } | null {
  const match = /^CREATE (?:UNIQUE )?(TABLE|INDEX) IF NOT EXISTS ([a-z_][a-z_0-9]*)/i.exec(sql.trim());
  return match ? { type: match[1]!.toLowerCase() as 'table' | 'index', name: match[2]! } : null;
}

async function tableColumns(db: Executor, name: string): Promise<Map<string, string>> {
  // The identifier only comes from code-owned DDL, never from user input.
  const rows = await db.execute(`PRAGMA table_info("${name}")`);
  return new Map(rows.rows.map((r) => [String(r.name), String(r.type).toUpperCase()]));
}

function expectedColumns(sql: string): Map<string, string> {
  const columns = new Map<string, string>();
  const body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')'));
  for (const line of body.split('\n')) {
    const match = /^\s*([a-z_][a-z_0-9]*)\s+(TEXT|INTEGER|REAL|BLOB|NUMERIC)\b/i.exec(line);
    if (match) columns.set(match[1]!, match[2]!.toUpperCase());
  }
  return columns;
}

async function verifyStructures(db: Executor, statements: readonly string[]): Promise<void> {
  for (const sql of statements) {
    const object = names(sql);
    if (object) {
      const found = await db.execute({ sql: 'SELECT type FROM sqlite_master WHERE name = ?', args: [object.name] });
      if (found.rows[0]?.type !== object.type) throw new Error(`מבנה ${object.name} חסר או אינו מסוג ${object.type}`);
      if (object.type === 'table') {
        const actual = await tableColumns(db, object.name);
        for (const [column, type] of expectedColumns(sql)) {
          if (actual.get(column) !== type) throw new Error(`מבנה ${object.name}.${column} שונה מנקודת הבסיס; דרושה מיגרציה ידנית`);
        }
      } else {
        const definition = /^CREATE (UNIQUE )?INDEX IF NOT EXISTS [a-z_][a-z_0-9]* ON ([a-z_][a-z_0-9]*) \(([^)]+)\)/i.exec(sql.trim());
        if (!definition) throw new Error(`הגדרת אינדקס ${object.name} אינה ניתנת לאימות`);
        const parent = await db.execute({ sql: 'SELECT tbl_name FROM sqlite_master WHERE name = ?', args: [object.name] });
        const actualColumns = await db.execute(`PRAGMA index_info("${object.name}")`);
        const wanted = definition[3]!.split(',').map((column) => column.trim());
        if (parent.rows[0]?.tbl_name !== definition[2] || actualColumns.rows.map((row) => String(row.name)).join(',') !== wanted.join(',')) {
          throw new Error(`מבנה האינדקס ${object.name} שונה מנקודת הבסיס`);
        }
        const list = await db.execute(`PRAGMA index_list("${definition[2]}")`);
        const index = list.rows.find((row) => row.name === object.name);
        if (Number(index?.unique) !== (definition[1] ? 1 : 0)) throw new Error(`ייחודיות האינדקס ${object.name} אינה תואמת`);
      }
    } else {
      const match = /^ALTER TABLE ([a-z_][a-z_0-9]*) ADD COLUMN ([a-z_][a-z_0-9]*)\s+(TEXT|INTEGER|REAL|BLOB|NUMERIC)\b/i.exec(sql.trim());
      if (!match || (await tableColumns(db, match[1]!)).get(match[2]!) !== match[3]!.toUpperCase()) {
        throw new Error('אימות שינוי העמודה נכשל');
      }
    }
  }
}

async function preflight(db: Executor, statements: readonly string[]): Promise<void> {
  for (const sql of statements) {
    const object = names(sql);
    if (object?.type === 'table') {
      const existing = await db.execute({ sql: 'SELECT type FROM sqlite_master WHERE name = ?', args: [object.name] });
      if (existing.rows.length) await verifyStructures(db, [sql]);
    }
    if (object?.type === 'index') {
      const existing = await db.execute({ sql: 'SELECT type FROM sqlite_master WHERE name = ?', args: [object.name] });
      if (existing.rows.length) await verifyStructures(db, [sql]);
    }
    const add = /^ALTER TABLE ([a-z_][a-z_0-9]*) ADD COLUMN ([a-z_][a-z_0-9]*)\b/i.exec(sql.trim());
    if (add && (await tableColumns(db, add[1]!)).has(add[2]!)) {
      throw new Error(`העמודה ${add[1]}.${add[2]} כבר קיימת ללא רישום מיגרציה; נדרש בירור ידני`);
    }
  }
}

export function validateMigrations(migrations: readonly Migration[]): void {
  let previous = '';
  for (const migration of migrations) {
    if (!/^\d{4}_[a-z][a-z0-9_]*$/.test(migration.id) || migration.id <= previous || !migration.statements.length) {
      throw new Error('מזהי המיגרציות אינם ייחודיים וממוינים בסדר עולה');
    }
    for (const sql of migration.statements) safeSql(sql);
    if (migration.expectedChecksum && migration.expectedChecksum !== checksum(migration.statements)) {
      throw new Error(`מיגרציה ${migration.id} שונתה לאחר פרסום; הוסף מיגרציה חדשה במקום לערוך אותה`);
    }
    previous = migration.id;
  }
}

/**
 * One transaction per migration, including its history record and verification.
 * `knownIds` are the migrations this code knows of, applied here or not — a
 * baseline-only run still recognises the later ones the database recorded.
 */
export async function runMigrations(
  client: Client,
  migrations: readonly Migration[],
  label: string,
  knownIds: readonly string[] = migrations.map((m) => m.id),
): Promise<void> {
  validateMigrations(migrations);
  await client.execute(HISTORY_DDL);
  const known = new Set(knownIds);
  const recorded = await client.execute('SELECT id FROM _schema_migrations');
  for (const row of recorded.rows) {
    if (!known.has(String(row.id))) throw new Error(`${label}: נמצאה מיגרציה חדשה מן הקוד; אין להריץ גרסה ישנה על המסד`);
  }
  for (const migration of migrations) {
    const transaction = await client.transaction('write');
    let committed = false;
    try {
      const existing = await transaction.execute({ sql: 'SELECT checksum FROM _schema_migrations WHERE id = ?', args: [migration.id] });
      if (existing.rows.length) {
        if (existing.rows[0]?.checksum !== checksum(migration.statements)) throw new Error(`${label} ${migration.id}: תוכן מיגרציה שכבר רצה השתנה`);
        await verifyStructures(transaction, migration.statements);
        console.info(`${label} ${migration.id}: כבר בוצעה`);
      } else {
        await preflight(transaction, migration.statements);
        for (const sql of migration.statements) await transaction.execute(sql);
        await verifyStructures(transaction, migration.statements);
        await transaction.execute({
          sql: 'INSERT INTO _schema_migrations (id, checksum, applied_at) VALUES (?, ?, ?)',
          args: [migration.id, checksum(migration.statements), new Date().toISOString()],
        });
        console.info(`${label} ${migration.id}: בוצעה`);
      }
      await transaction.commit();
      committed = true;
    } finally {
      if (!committed) await transaction.rollback().catch(() => undefined);
      transaction.close();
    }
  }
}
