/**
 * The first content of a new installation, once in the life of a database.
 *
 *   • starter — this site's content in code (`src/site/content/index.ts`):
 *     in the template, the home and contact pages, the accessibility
 *     statement (published: its text claims nothing), privacy and terms pages
 *     as DRAFTS for the owner to adapt, and the default menus;
 *   • demo — the template's example site on top (`src/site/content/demo.ts`):
 *     two services, a blog category with two posts, an "about" page, FAQ
 *     sections and an example testimonial that stays hidden until approved.
 *
 * Both go through the content loader (`@core/content/sync`) in `add` mode:
 * only what is missing is created, each as its declaration says (published or
 * draft). A marker in the admin database records each layer, so running this
 * again never brings back a page the owner deleted and never overwrites one
 * they edited — whatever happened to the database since.
 *
 * To load content again later — changed, added or removed in code — use
 * `npm run content` (docs/CONTENT-FROM-CODE.md): it compares, reports, and
 * protects what the owner changed in the admin. Bootstrap (the schema command
 * for production) never runs this script.
 */
import { eq } from 'drizzle-orm';
import { ensureSchemas, resetDbClients, adminDb } from '../../src/core/db/client';
import { settings as adminSettings } from '../../src/core/db/schema/admin';
import { applyContent } from '../../src/core/content/sync/apply';
import { mergeContent } from '../../src/core/content/sync/declare';
import { runReport, toText } from '../../src/core/content/sync/report';
import type { Environment } from '../../src/core/content/sync/plan';
import { SetupError } from './bootstrap-config';
import { demoContent, siteContent } from '../../src/site/content';

const MARKER_KEY = '__seed';

type Layer = 'starter' | 'demo';

/** When each layer was first loaded into this database, if it was. */
export async function readMarker(): Promise<Partial<Record<Layer, string>>> {
  const [row] = await adminDb().select({ value: adminSettings.value }).from(adminSettings).where(eq(adminSettings.key, MARKER_KEY)).limit(1);
  if (!row) return {};
  try { return JSON.parse(row.value) as Partial<Record<Layer, string>>; } catch { return {}; }
}

async function writeMarker(layers: Layer[]): Promise<void> {
  const now = new Date().toISOString();
  const marker = { ...(await readMarker()), ...Object.fromEntries(layers.map((layer) => [layer, now])) };
  const value = JSON.stringify(marker);
  await adminDb().insert(adminSettings)
    .values({ key: MARKER_KEY, value, updatedBy: 'system', updatedAt: new Date() })
    .onConflictDoUpdate({ target: adminSettings.key, set: { value, updatedAt: new Date() } });
}

export async function seedStarterData(options: {
  demo?: boolean;
  environment?: Environment;
  log?: (line: string) => void;
  /** Inside the running site: keep the shared connections (a script closes them). */
  keepClients?: boolean;
} = {}): Promise<void> {
  const log = options.log ?? ((line: string) => console.info(line));
  await ensureSchemas();
  try {
    const marker = await readMarker();
    const layers: Layer[] = [];
    if (marker.starter) log(`תוכן ההתחלה כבר נוצר (${marker.starter}); לא נוצר מחדש.`);
    else layers.push('starter');
    if (options.demo) {
      if (marker.demo) log(`אתר הדוגמה כבר נוצר (${marker.demo}); לא נוצר מחדש, כך שעריכות ומחיקות נשמרות.`);
      else layers.push('demo');
    }
    if (layers.length === 0) return;
    if (options.demo && !demoContent) {
      throw new SetupError('אין באתר הזה תוכן דוגמה (demoContent ב-src/site/content).');
    }

    const content = mergeContent(layers.includes('starter') ? siteContent : null, layers.includes('demo') ? demoContent : null);
    const result = await applyContent(content, {
      mode: 'add',
      // Each entry as its declaration says, as the first deployment always did.
      publish: 'publish',
      environment: options.environment ?? 'development',
    });
    log(toText(runReport(result)));
    if (result.status !== 'ok') {
      throw new SetupError('חלק מתוכן ההתחלה לא נכתב (ראו למעלה). אחרי התיקון אפשר להריץ שוב: מה שכבר נכתב לא ייכתב פעמיים.');
    }
    await writeMarker(layers);
  } finally {
    if (!options.keepClients) resetDbClients();
  }
}
