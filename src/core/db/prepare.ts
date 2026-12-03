import 'server-only';
import { sql } from 'drizzle-orm';
import { adminDb } from './client';
import { openBootstrapClient, readBootstrapConfig, SetupError, type SetupEnvironment } from '../../../scripts/db/bootstrap-config';
import { assess, inspectDatabase, LABEL, type SiteInspection } from '../../../scripts/db/preflight';
import { runDatabaseSetup, safeMessage } from '../../../scripts/db/run';
import { readMarker, seedStarterData } from '../../../scripts/db/seed';

/**
 * PREPARING THE DATABASES FROM THE ADMIN.
 *
 * The same work `npm run bootstrap` and `npm run db:seed` do — stamp each
 * database with the environment it belongs to, apply and record the schema,
 * load the starter content once — started by a person signed in to the admin,
 * so a site can be set up with nothing but a browser.
 *
 * Nothing new is trusted:
 *
 *   • the connections are the ones the running site already holds (the
 *     content database's write token, which publishing uses, and the admin
 *     database's token); the site already creates its own tables with them;
 *   • the checks are bootstrap's own (`scripts/db/preflight.ts`): a database
 *     stamped for another environment, swapped URLs or databases from two
 *     different sites stop it before anything is written;
 *   • the starter content goes through the content loader in `add` mode, once
 *     in the life of a database, exactly as `npm run db:seed` does.
 *
 * The button adopts its own databases: tables the site created by itself
 * before anyone pressed it (the first sign-in creates the admin tables) are
 * stamped with the site's own environment — the confirmation the command line
 * asks for with CONFIRM_ADOPT. A database already stamped for another
 * environment is never adopted.
 *
 * The same button applies schema upgrades a later version of the code brings
 * (normally the Database workflow's job), so nobody needs a terminal for them.
 */

export type DatabaseState = 'ready' | 'setup' | 'problem';

export interface DatabaseReadiness {
  state: DatabaseState;
  environment: SetupEnvironment | null;
  /** What pressing the button will do, in the owner's words. Empty when ready. */
  steps: string[];
  /** Why the button cannot help: a person has to look. */
  problems: string[];
}

const ENVIRONMENT_LABEL: Record<SetupEnvironment, string> = {
  development: 'פיתוח (development)',
  preview: 'תצוגה מקדימה (preview)',
  production: 'האתר החי (production)',
};

export function environmentLabel(environment: SetupEnvironment): string {
  return ENVIRONMENT_LABEL[environment];
}

async function inspectBoth(environment: SetupEnvironment): Promise<SiteInspection> {
  const config = readBootstrapConfig();
  const clients = {
    public: openBootstrapClient(config.publicUrl, config.publicToken),
    admin: openBootstrapClient(config.adminUrl, config.adminToken),
  };
  try {
    const out = {} as SiteInspection;
    for (const kind of ['public', 'admin'] as const) {
      try {
        out[kind] = await inspectDatabase(clients[kind], kind);
      } catch {
        throw new SetupError(`לא ניתן לקרוא את מסד ה${LABEL[kind]} של סביבת ${environment}. בדקו את הכתובת והטוקן שלו בהגדרות האירוח.`);
      }
    }
    return out;
  } finally {
    clients.public.close();
    clients.admin.close();
  }
}

/**
 * Starter content is due only on a database that has none of it and no content
 * at all: a site whose content was loaded another way (the Content workflow)
 * is not asked to load it again.
 */
async function starterDue(): Promise<boolean> {
  try {
    const marker = await readMarker();
    if (marker.starter) return false;
    const rows = await adminDb().all<{ n: number }>(sql`SELECT count(*) AS n FROM entries`);
    return Number(rows[0]?.n ?? 0) === 0;
  } catch {
    // No tables yet: nothing has been loaded.
    return true;
  }
}

/** Read-only: where the databases stand, and what the button would do. */
export async function databaseReadiness(): Promise<DatabaseReadiness> {
  let environment: SetupEnvironment | null = null;
  try {
    environment = readBootstrapConfig().environment;
    const inspection = await inspectBoth(environment);
    const assessment = assess(inspection, { environment, adopt: environment });
    if (assessment.problems.length) return { state: 'problem', environment, steps: [], problems: assessment.problems };

    const steps: string[] = [];
    if (assessment.stamp.length) {
      steps.push(`לסמן את ${assessment.stamp.length === 2 ? 'שני המסדים' : `מסד ה${LABEL[assessment.stamp[0]!.kind]}`} כשייכים לסביבת ${environmentLabel(environment)}.`);
    }
    for (const kind of ['public', 'admin'] as const) {
      const pending = inspection[kind].pending.length;
      if (pending) steps.push(`להשלים את מבנה מסד ה${LABEL[kind]} (${pending === 1 ? 'שלב אחד' : `${pending} שלבים`}).`);
    }
    if (await starterDue()) steps.push('לטעון את תוכן ההתחלה: דף הבית, יצירת קשר, הצהרת נגישות, טיוטות של מדיניות פרטיות ותנאי שימוש, ותפריטים.');
    return { state: steps.length ? 'setup' : 'ready', environment, steps, problems: [] };
  } catch (error) {
    return { state: 'problem', environment, steps: [], problems: [safeMessage(error)] };
  }
}

let confirmedReady = false;

/**
 * `databaseReadiness`, for every admin page (the attention panel): once the
 * databases are ready, this process does not ask again — what changes that is
 * a new version of the code, which is a new deployment and a new process.
 */
export async function databaseReadinessCached(): Promise<DatabaseReadiness> {
  if (confirmedReady) return { state: 'ready', environment: readBootstrapConfig().environment, steps: [], problems: [] };
  const readiness = await databaseReadiness();
  if (readiness.state === 'ready') confirmedReady = true;
  return readiness;
}

export interface PrepareOutcome {
  ok: boolean;
  /** What was done, line by line, in Hebrew. Never a URL or a token. */
  lines: string[];
  error?: string;
}

let running: Promise<PrepareOutcome> | null = null;

/**
 * Do it: bootstrap's checks and schema work, then the starter content when it
 * is due. Safe to press again: what is done is skipped. `confirmEnvironment`
 * is the environment the page showed the person; a mismatch writes nothing.
 */
export async function prepareDatabases(confirmEnvironment: string): Promise<PrepareOutcome> {
  // One at a time in this server: a double click must not race itself.
  running ??= (async () => {
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    try {
      const environment = readBootstrapConfig().environment;
      if (confirmEnvironment !== environment) {
        return { ok: false, lines, error: `הדף הציג את סביבת ${confirmEnvironment}, והאתר פועל בסביבת ${environment}. רעננו את הדף ונסו שוב.` };
      }
      const seedDue = await starterDue();
      await runDatabaseSetup({ adopt: environment, log });
      if (seedDue) await seedStarterData({ environment, keepClients: true, log });
      log('מסדי הנתונים מוכנים.');
      confirmedReady = false;
      return { ok: true, lines };
    } catch (error) {
      return { ok: false, lines, error: safeMessage(error) };
    }
  })().finally(() => {
    running = null;
  });
  return running;
}
