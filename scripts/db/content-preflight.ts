import { openBootstrapClient, readBootstrapConfig, SetupError, type BootstrapConfig } from './bootstrap-config';
import { assess, inspectDatabase, LABEL, type SiteInspection } from './preflight';

/**
 * BEFORE CONTENT IS WRITTEN: are these the right databases, and are they ready?
 *
 * The same read-only inspection `npm run bootstrap` starts with
 * (`./preflight`): the stamps say which environment and which site each
 * database belongs to, so content meant for the preview cannot land in
 * production because a secret was pasted into the wrong place. Content is
 * written only to databases bootstrap has already brought to the current
 * schema; this never stamps or migrates anything.
 */
export async function assertContentDatabases(): Promise<BootstrapConfig> {
  const config = readBootstrapConfig();
  const problems: string[] = [];
  const clients = {
    public: openBootstrapClient(config.publicUrl, config.publicToken),
    admin: openBootstrapClient(config.adminUrl, config.adminToken),
  };
  try {
    const inspection = {} as SiteInspection;
    for (const kind of ['public', 'admin'] as const) {
      try {
        inspection[kind] = await inspectDatabase(clients[kind], kind);
      } catch {
        throw new SetupError(`לא ניתן לקרוא את מסד ה${LABEL[kind]}. בדקו את הכתובת והטוקן שלו בסביבה (${kind === 'public' ? 'CONTENT_DB_URL, CONTENT_DB_WRITE_TOKEN' : 'ADMIN_DB_URL, ADMIN_DB_AUTH_TOKEN'}). לא נכתב דבר.`);
      }
    }
    const assessment = assess(inspection, { environment: config.environment, adopt: config.adopt });
    problems.push(...assessment.problems);
    for (const kind of ['public', 'admin'] as const) {
      const db = inspection[kind];
      if (db.empty || db.pending.length) {
        problems.push(`מסד ה${LABEL[kind]} ${db.empty ? 'ריק' : `ממתין ל-${db.pending.length} עדכוני מבנה`}: הריצו קודם ${config.environment === 'development' ? 'npm run setup (או npm run bootstrap)' : 'npm run bootstrap (ב-GitHub: ה-workflow בשם Database)'}.`);
      }
      if (!db.stamp && config.environment !== 'development') {
        problems.push(`מסד ה${LABEL[kind]} עוד לא סומן כשייך לסביבה כלשהי: הריצו קודם npm run bootstrap לסביבת ${config.environment}.`);
      }
    }
  } finally {
    clients.public.close();
    clients.admin.close();
  }
  if (problems.length) {
    throw new SetupError(`המסדים אינם מוכנים לטעינת תוכן; לא נכתב דבר.\n${[...new Set(problems)].map((p) => `- ${p}`).join('\n')}`);
  }
  return config;
}
