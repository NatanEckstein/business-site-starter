import { createHash } from 'node:crypto';
import type { Client, Transaction } from '@libsql/client';

/**
 * SCHEMA UPGRADES AFTER THE BASELINE.
 *
 * The baseline (`ddl.ts`) is frozen. Every later change is an additive upgrade
 * listed here, once, and used in two places:
 *
 *   • `scripts/db/migrations.ts` appends them to the admin migrations, so
 *     `npm run bootstrap` applies, verifies and records them — the documented
 *     path, run before the code that needs them is deployed;
 *   • `ensureAdminSchema()` brings a database the operator did not bootstrap up
 *     to the same shape: a fresh clone in development, the test suite, and a
 *     production site whose upgrade step was forgotten.
 *
 * The second path records what it applied in the same history table, with the
 * same checksum, so a later bootstrap finds the upgrade done and only verifies
 * it. It runs only statements the migration runner accepts as safe — a new
 * table or index, or a new column — each upgrade in one write transaction, so
 * it is applied whole or not at all, and a second instance starting at the
 * same moment waits for the first and then finds it recorded. A column that
 * exists without a record is refused here exactly as bootstrap refuses it:
 * something other than this code made it, and that needs a person.
 *
 * Never edit a released upgrade; append a new one.
 */

export interface SchemaUpgrade {
  /** `NNNN_name`, after `0001_initial`. Never renamed once released. */
  id: string;
  statements: readonly string[];
}

/**
 * Append a schema change here as `{ id: '0002_<name>', statements: [...] }`,
 * then pin its checksum in `scripts/db/migrations.ts` once it is released.
 * Only additive SQL is accepted: a new table, a new index, or a new column
 * (`ALTER TABLE … ADD COLUMN …` with a default). See docs/DEPLOY.md,
 * "Schema changes".
 */
export const ADMIN_UPGRADES: readonly SchemaUpgrade[] = [
  {
    // An image the owner marked decorative: its empty alt text is a decision,
    // not a gap, so the media library stops reporting it as missing.
    id: '0002_media_decorative',
    statements: [`ALTER TABLE media ADD COLUMN decorative INTEGER NOT NULL DEFAULT 0`],
  },
];

export const MIGRATION_HISTORY_DDL = `CREATE TABLE IF NOT EXISTS _schema_migrations (
  id TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL
)`;

export function migrationChecksum(statements: readonly string[]): string {
  return createHash('sha256').update(statements.join('\0')).digest('hex');
}

const ADD_COLUMN = /^ALTER TABLE ([a-z_][a-z_0-9]*) ADD COLUMN ([a-z_][a-z_0-9]*)\s/i;

async function hasColumn(db: Pick<Transaction, 'execute'>, table: string, column: string): Promise<boolean> {
  // Both names come from the statements above, never from input.
  const rows = await db.execute(`PRAGMA table_info("${table}")`);
  return rows.rows.some((row) => String(row.name) === column);
}

/**
 * Apply every upgrade the database has not recorded, and record it: one write
 * transaction each, rolled back whole on any failure.
 */
export async function applyUpgrades(client: Pick<Client, 'execute' | 'transaction'>, upgrades: readonly SchemaUpgrade[]): Promise<void> {
  await client.execute(MIGRATION_HISTORY_DDL);
  for (const upgrade of upgrades) {
    const transaction = await client.transaction('write');
    let committed = false;
    try {
      const recorded = await transaction.execute({ sql: 'SELECT 1 FROM _schema_migrations WHERE id = ?', args: [upgrade.id] });
      if (!recorded.rows.length) {
        for (const statement of upgrade.statements) {
          const column = ADD_COLUMN.exec(statement.trim());
          if (column && (await hasColumn(transaction, column[1]!, column[2]!))) {
            throw new Error(`העמודה ${column[1]}.${column[2]} כבר קיימת ללא רישום מיגרציה; נדרש בירור ידני`);
          }
          await transaction.execute(statement);
        }
        await transaction.execute({
          sql: 'INSERT INTO _schema_migrations (id, checksum, applied_at) VALUES (?, ?, ?)',
          args: [upgrade.id, migrationChecksum(upgrade.statements), new Date().toISOString()],
        });
      }
      await transaction.commit();
      committed = true;
    } finally {
      if (!committed) await transaction.rollback().catch(() => undefined);
      transaction.close();
    }
  }
}
