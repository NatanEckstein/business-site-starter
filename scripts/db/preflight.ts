import { randomBytes } from 'node:crypto';
import type { Client } from '@libsql/client';
import { MIGRATIONS, type DatabaseKind } from './migrations';
import type { SetupEnvironment } from './bootstrap-config';

/**
 * WHICH DATABASES THESE ARE, BEFORE ANYTHING IS WRITTEN.
 *
 * A database URL is a secret, so nobody can look at it and tell whether it is
 * the preview's or production's. The databases say it themselves: the first
 * setup stamps each one (`_deployment`) with its role (public or admin), the
 * environment it belongs to, and a pair id shared by the two databases of one
 * site. Every later run reads the stamps first, with read-only queries, and
 * stops before changing anything when
 *
 *   - a database belongs to another environment (preview settings that point
 *     at production, or the reverse);
 *   - the URLs are swapped (the public URL reaches the admin database);
 *   - the two databases are not one pair;
 *   - a database records migrations this code does not know (it is newer);
 *   - a database already holds data but was never stamped, outside
 *     development, and the operator did not confirm adopting it
 *     (CONFIRM_ADOPT=<environment>).
 *
 * A new, empty database is stamped without asking: there is nothing in it to
 * protect. The stamp is the deployment's, not the site's: the application
 * never reads it and no export carries it. Adapted from the engine this
 * template shares its history with.
 */

export const STAMP_TABLE = '_deployment';
const STAMP_DDL = `CREATE TABLE IF NOT EXISTS ${STAMP_TABLE} (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`;

export const LABEL: Record<DatabaseKind, string> = { public: 'תוכן', admin: 'ניהול' };
const URL_VARIABLE: Record<DatabaseKind, string> = { public: 'CONTENT_DB_URL', admin: 'ADMIN_DB_URL' };

export interface DeploymentStamp {
  role: string;
  environment: string;
  pair: string;
}

export interface DatabaseInspection {
  kind: DatabaseKind;
  /** No tables at all: a database just created at the provider. */
  empty: boolean;
  stamp: DeploymentStamp | null;
  applied: string[];
  pending: string[];
  /** Recorded migrations this code does not know: the database is newer than the code. */
  unknown: string[];
}

export interface SiteInspection {
  public: DatabaseInspection;
  admin: DatabaseInspection;
}

export interface Target {
  environment: SetupEnvironment;
  adopt: string | null;
}

export interface Assessment {
  /** Reasons to stop before any change. Empty means the run may go ahead. */
  problems: string[];
  /** Databases that will be stamped now, and why. */
  stamp: Array<{ kind: DatabaseKind; reason: 'new' | 'adopted' | 'joins-pair' }>;
  /** The pair id both databases carry, when one is already stamped. */
  pair: string | null;
}

type Reader = Pick<Client, 'execute'>;

// Tables a provider or SQLite itself may keep in a new database.
const INTERNAL = /^(sqlite_|libsql_|_litestream)/;

async function tables(db: Reader): Promise<Set<string>> {
  const rows = await db.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
  return new Set(rows.rows.map((row) => String(row.name)).filter((name) => !INTERNAL.test(name)));
}

/** Read-only: what one database holds. */
export async function inspectDatabase(db: Reader, kind: DatabaseKind): Promise<DatabaseInspection> {
  const present = await tables(db);
  let stamp: DeploymentStamp | null = null;
  if (present.has(STAMP_TABLE)) {
    const rows = await db.execute(`SELECT key, value FROM ${STAMP_TABLE}`);
    const values = new Map(rows.rows.map((row) => [String(row.key), String(row.value)]));
    stamp = { role: values.get('role') ?? '', environment: values.get('environment') ?? '', pair: values.get('pair') ?? '' };
  }
  const applied = present.has('_schema_migrations')
    ? (await db.execute('SELECT id FROM _schema_migrations ORDER BY id')).rows.map((row) => String(row.id))
    : [];
  const known = MIGRATIONS[kind].map((migration) => migration.id);
  return {
    kind,
    empty: present.size === 0,
    stamp,
    applied,
    pending: known.filter((id) => !applied.includes(id)),
    unknown: applied.filter((id) => !known.includes(id)),
  };
}

/** Decide, from the inspection alone, whether this run may change anything. */
export function assess(site: SiteInspection, target: Target): Assessment {
  const problems: string[] = [];
  const stamp: Assessment['stamp'] = [];
  const kinds: DatabaseKind[] = ['public', 'admin'];

  for (const kind of kinds) {
    const db = site[kind];
    const label = `מסד ה${LABEL[kind]}`;
    const swapped = Boolean(db.stamp && db.stamp.role !== kind);
    // On a swapped database every migration of the other kind looks unknown; the swap is the problem.
    if (db.unknown.length && !swapped) {
      problems.push(`${label}: רשומות בו מיגרציות שהקוד הזה לא מכיר (${db.unknown.join(', ')}). המסד עודכן מגרסה חדשה יותר של הקוד; הריצו מהענף העדכני.`);
    }
    if (db.stamp) {
      if (swapped) {
        const other = db.stamp.role === 'public' || db.stamp.role === 'admin' ? `מסד ה${LABEL[db.stamp.role]}` : 'מסד לא מזוהה';
        problems.push(`${label}: ${URL_VARIABLE[kind]} מפנה ל${other} של האתר. ייתכן שהכתובות הוחלפו ביניהן.`);
      }
      if (db.stamp.environment !== target.environment) {
        problems.push(`${label}: שייך לסביבת ${db.stamp.environment || 'לא ידועה'}, וההרצה היא לסביבת ${target.environment}. בדקו את הכתובות והסודות של סביבת ${target.environment}.`);
      }
      if (!db.stamp.pair) problems.push(`${label}: סימון הסביבה במסד אינו שלם. נדרש בירור ידני.`);
    } else if (db.empty) {
      stamp.push({ kind, reason: 'new' });
    } else if (target.environment === 'development' || target.adopt === target.environment) {
      stamp.push({ kind, reason: 'adopted' });
    } else {
      problems.push(`${label}: כבר מכיל נתונים, אבל עוד לא סומן כשייך לסביבה כלשהי. אם זה בוודאות המסד של סביבת ${target.environment}, הריצו שוב עם CONFIRM_ADOPT=${target.environment}.`);
    }
  }

  const pairs = kinds.map((kind) => site[kind].stamp?.pair).filter((pair): pair is string => Boolean(pair));
  if (pairs.length === 2 && pairs[0] !== pairs[1]) {
    problems.push('שני המסדים אינם זוג אחד: מסד הניהול ומסד התוכן הוקמו כחלק מאתרים או מהקמות שונות. בדקו ש-CONTENT_DB_URL ו-ADMIN_DB_URL הם של אותו אתר ושל אותה סביבה.');
  }
  for (const entry of stamp) {
    const partner = site[entry.kind === 'public' ? 'admin' : 'public'];
    if (entry.reason === 'new' && partner.stamp) entry.reason = 'joins-pair';
  }
  return { problems, stamp, pair: pairs[0] ?? null };
}

/**
 * Stamp the databases the assessment named. One atomic batch per database;
 * call only after `assess` found no problem.
 */
export async function writeStamps(
  clients: Record<DatabaseKind, Pick<Client, 'batch'>>,
  assessment: Assessment,
  environment: SetupEnvironment,
): Promise<void> {
  if (assessment.problems.length) throw new Error('writeStamps called despite problems');
  const pair = assessment.pair ?? `pair-${randomBytes(8).toString('hex')}`;
  const now = new Date().toISOString();
  for (const { kind } of assessment.stamp) {
    const values: Array<[string, string]> = [['role', kind], ['environment', environment], ['pair', pair]];
    await clients[kind].batch([
      STAMP_DDL,
      ...values.map(([key, value]) => ({ sql: `INSERT OR IGNORE INTO ${STAMP_TABLE} (key, value, updated_at) VALUES (?, ?, ?)`, args: [key, value, now] })),
    ], 'write');
  }
}
