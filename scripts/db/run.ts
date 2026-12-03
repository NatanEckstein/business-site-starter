import type { Client } from '@libsql/client';
import { openBootstrapClient, readBootstrapConfig, SetupError } from './bootstrap-config';
import { MIGRATIONS, type DatabaseKind } from './migrations';
import { runMigrations } from './migration-runner';
import { assess, inspectDatabase, LABEL, writeStamps, type Assessment, type SiteInspection } from './preflight';

const CONNECTION_HELP: Record<DatabaseKind, string> = {
  public: 'CONTENT_DB_URL ו-CONTENT_DB_WRITE_TOKEN',
  admin: 'ADMIN_DB_URL ו-ADMIN_DB_AUTH_TOKEN',
};

/** A message safe to print: ours, or the migration runner's own words; never a driver's. */
export function safeMessage(error: unknown): string {
  if (error instanceof SetupError) return error.message;
  // The content loader's own refusals (another run holds the lock, the plan
  // changed): worded for the operator, never carrying a URL or a token.
  if (error instanceof Error && error.name === 'SyncError') return error.message;
  if (error instanceof Error && /^(תוכן|ניהול) |^מיגרציה |^מזהי המיגרציות|^העמודה |^מבנה |^אימות שינוי|^הגדרת אינדקס|^ייחודיות האינדקס/.test(error.message)) return error.message;
  return 'פעולת מסד הנתונים נכשלה; בדקו הרשאות, זמינות וסכימה אצל ספק המסד.';
}

async function inspect(clients: Record<DatabaseKind, Client>): Promise<SiteInspection> {
  const out: Partial<SiteInspection> = {};
  // Each database alone, so a connection problem names the right one.
  for (const kind of ['public', 'admin'] as const) {
    try {
      out[kind] = await inspectDatabase(clients[kind], kind);
    } catch {
      throw new SetupError(`לא ניתן לקרוא את מסד ה${LABEL[kind]}: בדקו את ${CONNECTION_HELP[kind]}, ושהמסד קיים אצל הספק. לא בוצע שום שינוי.`);
    }
  }
  return out as SiteInspection;
}

/**
 * Read both databases, decide, and – unless this is a check – stamp and
 * migrate them. Nothing is written before both have been read and every
 * check has passed. Each database keeps its own migration history, one
 * transaction per migration, so a failure in the second leaves the first
 * complete and recorded; the next run skips what is done and continues.
 */
export async function runDatabaseSetup(options: {
  check?: boolean;
  log?: (line: string) => void;
  /**
   * The environment the operator confirmed adopting unstamped, non-empty
   * databases into — what CONFIRM_ADOPT says on the command line. The admin's
   * "prepare the databases" button passes its own environment: the databases
   * it prepares are the ones the running site already reads and writes.
   */
  adopt?: string | null;
} = {}): Promise<{ inspection: SiteInspection; assessment: Assessment }> {
  const log = options.log ?? ((line: string) => console.info(line));
  const read = readBootstrapConfig();
  const config = options.adopt === undefined ? read : { ...read, adopt: options.adopt };
  const clients: Record<DatabaseKind, Client> = {
    public: openBootstrapClient(config.publicUrl, config.publicToken),
    admin: openBootstrapClient(config.adminUrl, config.adminToken),
  };
  try {
    const inspection = await inspect(clients);
    const assessment = assess(inspection, { environment: config.environment, adopt: config.adopt });
    for (const kind of ['public', 'admin'] as const) {
      const db = inspection[kind];
      const planned = assessment.stamp.find((entry) => entry.kind === kind);
      log(`מסד ה${LABEL[kind]}: ${db.stamp ? `שייך לסביבת ${db.stamp.environment}` : planned ? `יסומן כשייך לסביבת ${config.environment}` : 'לא מסומן'}; `
        + (db.pending.length ? `${db.pending.length} מיגרציות ממתינות (${db.pending.join(', ')})` : `כל ${MIGRATIONS[kind].length} המיגרציות כבר הוחלו`));
    }
    if (assessment.problems.length) {
      throw new SetupError(`בדיקת המוכנות נכשלה; לא בוצע שום שינוי.\n${assessment.problems.map((problem) => `- ${problem}`).join('\n')}`);
    }
    if (options.check) {
      log('בדיקת מוכנות בלבד: המסדים והסביבה תואמים. לא בוצע שום שינוי.');
      return { inspection, assessment };
    }
    await writeStamps(clients, assessment, config.environment);
    for (const kind of ['public', 'admin'] as const) {
      try {
        await runMigrations(clients[kind], MIGRATIONS[kind], LABEL[kind]);
      } catch (error) {
        throw new SetupError(`עדכון המבנה של מסד ה${LABEL[kind]} נכשל: ${safeMessage(error)}\nמה שהושלם נשמר ונרשם; אחרי תיקון הבעיה הריצו שוב.`);
      }
    }
    return { inspection, assessment };
  } finally {
    clients.public.close();
    clients.admin.close();
  }
}

/** Print what is safe to print, and exit with failure. */
export function reportBootstrapError(error: unknown): never {
  console.error(safeMessage(error));
  process.exit(1);
}
