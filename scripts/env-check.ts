/**
 * `npm run env:check` — what the running process sees, and whether it could
 * work. `npm run env:check:deploy` (run first by `npm run build`) is the
 * deployment preflight: with APP_ENV unset it checks as production, and it
 * fails the build listing every missing or unsafe setting together with how
 * to obtain or fix it — never a value.
 *
 * Variables with development defaults count as configured locally and as
 * missing in production — exactly the distinction a deploy pipeline needs.
 */
import './lib/load-env';
import { filledFromFiles } from './lib/load-env';
import { diagnoseEnvironment, ENV_VARS, isRequiredNow, SITE_URL_SOURCE_LABEL, type EnvVarMeta } from '../src/core/env';
import { sanitizeEnvValue } from '../src/core/env/sanitize';

// A real build is a deployment gate. CI/local builds explicitly opt into
// APP_ENV=development; an omitted (or blank) APP_ENV is checked as production
// here, as the running application reads it (`readAppEnv`).
const deploy = process.argv.includes('--deploy');
if (deploy && !sanitizeEnvValue(process.env.APP_ENV, 'APP_ENV')) process.env.APP_ENV = 'production';

// Checking a production configuration from a developer's computer — the
// secrets file sourced into the shell, as docs/DEPLOY.md suggests — must judge
// that file, not this computer: `.env.local` would otherwise fill in whatever
// the file lacks (a development SITE_URL, the local SESSION_SECRET and admin
// list) and the verdict would be wrong both ways. So when the shell, not a
// file, asks for a production check, the files' values are set aside. A local
// `npm run build` (APP_ENV=development from `.env.local`) is unaffected.
const setAside: string[] = [];
if (deploy && !filledFromFiles.has('APP_ENV') && sanitizeEnvValue(process.env.APP_ENV, 'APP_ENV') === 'production') {
  for (const key of filledFromFiles) {
    delete process.env[key];
    setAside.push(key);
  }
}

type State = 'set' | 'platform' | 'default' | 'empty';

/** What each optional capability needs, so "off" is a choice and not a mystery. */
const CAPABILITIES: Array<{ label: string; names: string[]; off: string }> = [
  { label: 'התראה במייל על פנייה חדשה', names: ['EMAIL_API_URL', 'EMAIL_API_KEY', 'EMAIL_FROM'], off: 'כבויה: פניות נשמרות בתיבת הפניות בלי מייל.' },
  { label: 'נמען ברירת מחדל להתראות', names: ['EMAIL_DEFAULT_TO'], off: 'אין: כל עוד בהגדרות האתר אין מייל לקבלת פניות או מייל ציבורי, לא נשלחת התראה.' },
  { label: 'הפניית כל ההתראות לכתובת בדיקה', names: ['EMAIL_OVERRIDE_TO'], off: 'כבויה: ההתראות נשלחות לכתובת שבהגדרות האתר.' },
  { label: 'העלאת קבצים פרטיים (API בלבד)', names: ['S3_PRIVATE_BUCKET'], off: 'כבויה: העלאה פרטית נחסמת; קבצים ציבוריים לא מושפעים.' },
  { label: 'סקריפטים של צד שלישי ב-CSP', names: ['CSP_SCRIPT_SRC_EXTRA'], off: 'כבוי: ה-CSP המחמיר בתוקף.' },
];

function main(): void {
  const env = diagnoseEnvironment();
  const values = env as unknown as Record<string, unknown>;
  console.info(`בדיקת סביבה · APP_ENV=${env.APP_ENV}${env.isProd ? ' (בדיקת פריסה)' : ''}\n`);
  if (setAside.length) {
    console.info(`  ערכים מקבצי ‎.env‎ של המחשב הזה לא נלקחו בחשבון (${setAside.length}): הבדיקה היא של מה שהגדרת בסביבה עצמה.\n`);
  }

  const rows = ENV_VARS.map((meta) => {
    const explicit = (process.env[meta.name] ?? '').trim();
    const resolved = values[meta.name];
    const hasValue = resolved !== undefined && resolved !== null && resolved !== '' && resolved !== false;
    // SITE_URL left unset on Vercel is the address Vercel gave the deployment.
    const fromPlatform = meta.name === 'SITE_URL' && !explicit && env.siteUrlSource.startsWith('vercel-');
    const state: State = explicit ? 'set' : fromPlatform ? 'platform' : hasValue ? 'default' : 'empty';
    return { meta, state, required: isRequiredNow(meta, env), length: explicit.length };
  });

  for (const row of rows) {
    const mark = row.state === 'empty' ? (row.required ? '✗' : '·')
      : row.state === 'default' ? '~'
      : row.state === 'platform' && env.siteUrlSource === 'vercel-deployment' ? '!' : '✓';
    const detail = row.state === 'set'
      ? row.meta.secret ? `מוגדר · ${row.length} תווים` : 'מוגדר'
      : row.state === 'platform' ? SITE_URL_SOURCE_LABEL[env.siteUrlSource]
      : row.state === 'default' ? 'ברירת מחדל של פיתוח'
        : row.required ? 'חסר – נדרש בסביבה הזו' : 'לא הוגדר (אופציונלי)';
    console.info(`  ${mark} ${row.meta.name.padEnd(30)} ${detail}`);
  }

  console.info('\nיכולות אופציונליות:');
  for (const capability of CAPABILITIES) {
    const on = capability.names.every((name) => (process.env[name] ?? '').trim());
    console.info(`  ${on ? '✓' : '·'} ${capability.label}: ${on ? 'פעילה' : capability.off}`);
  }

  // A variable missing and also named by a problem is told once, with the problem's wording.
  const problemNames = new Set(env.problems.map((problem) => problem.name));
  const missing = rows.filter((row) => row.required && row.state === 'empty' && !problemNames.has(row.meta.name));
  const errors = env.problems.filter((problem) => problem.level === 'error');
  const warnings = env.problems.filter((problem) => problem.level === 'warning');

  console.info('');
  if (missing.length || errors.length) {
    console.error(`הסביבה אינה מוכנה${env.isProd ? ' לפריסה' : ''}: ${missing.length + errors.length} דברים לתקן, לפי סדר העבודה.\n`);
    // One group per service, in the order of the setup guide: what it is for,
    // where it is done, and each value still missing there.
    const todo = [
      ...missing.map((row) => ({ name: row.meta.name, line: `  ✗ ${row.meta.name} חסר.\n    ${howTo(row.meta)}` })),
      ...errors.map((problem) => ({ name: problem.name, line: `  ✗ ${problem.name}: ${problem.message}` })),
    ];
    let number = 0;
    for (const step of SETUP_STEPS) {
      const lines = todo.filter((item) => step.names === 'rest' ? !NAMED.has(item.name) : step.names.includes(item.name));
      if (!lines.length) continue;
      number += 1;
      console.error(`${number}. ${step.title}${step.link ? ` · ${step.link}` : ''}`);
      if (step.why) console.error(`   ${step.why}`);
      for (const item of lines) console.error(`${item.line}\n`);
    }
    for (const problem of warnings) console.error(`  ! ${problem.name}: ${problem.message}\n`);
    console.error(process.env.VERCEL
      ? `איפה מגדירים: ב-Vercel, הפרויקט → Settings → Environment Variables (${VERCEL_ENV_PAGE}), ואחרי השמירה Deployments → ⋯ → Redeploy.`
      : 'איפה מגדירים: בלוח הבקרה של האירוח, במשתני הסביבה של השרת.');
    console.error(`המדריך, צעד אחר צעד: ${guideLink('docs/guides/1-infrastructure.md')} · מדריך הייחוס: ${guideLink('docs/DEPLOY.md')}`);
    process.exit(1);
  }
  for (const problem of warnings) console.info(`  ! ${problem.name}: ${problem.message}`);

  if (env.isProd) {
    console.info(`הסביבה מוכנה לפרודקשן${warnings.length ? ` (${warnings.length} אזהרות)` : ''}.`);
    return;
  }
  const pending = rows.filter((row) => row.meta.importance === 'production' && row.state === 'empty');
  console.info('הסביבה תקינה לפיתוח.');
  if (pending.length) {
    console.info(`  לפני פריסה לפרודקשן יידרשו גם: ${pending.map((row) => row.meta.name).join(', ')} (docs/guides/1-infrastructure.md).`);
  }
}

function howTo(meta: EnvVarMeta): string {
  return `${meta.label}: ${meta.help}`;
}

/**
 * The setup guide's order (docs/guides/1-infrastructure.md), so a failed first
 * deployment reads as the list of what to do next, each with where it is done.
 * Links are to the provider's own screens; nothing here prints a value.
 */
const SETUP_STEPS: Array<{ title: string; why?: string; link?: string; names: string[] | 'rest' }> = [
  {
    title: 'משתני הסביבה: שני מפתחות אקראיים',
    why: 'ערכים שרק האתר מכיר. לכל אחד ערך משלו: 40 תווים אקראיים (אותיות וספרות) ממחולל סיסמאות, או הפלט של openssl rand -hex 32.',
    names: ['SESSION_SECRET', 'CRON_SECRET'],
  },
  {
    title: 'מסדי הנתונים (Turso)', link: 'https://app.turso.tech',
    why: 'כאן האתר שומר את התוכן ואת הפניות: מסד אחד לתוכן שפורסם, ואחד לניהול.',
    names: ['CONTENT_DB_URL', 'CONTENT_DB_READ_TOKEN', 'CONTENT_DB_WRITE_TOKEN', 'ADMIN_DB_URL', 'ADMIN_DB_AUTH_TOKEN'],
  },
  {
    title: 'אחסון התמונות (Cloudflare R2)', link: 'https://dash.cloudflare.com/?to=/:account/r2/overview',
    why: 'לשרת של האירוח אין דיסק קבוע, ולכן התמונות שבעל העסק מעלה נשמרות כאן.',
    names: ['S3_ENDPOINT', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLIC_BUCKET', 'S3_PUBLIC_BASE_URL', 'S3_PRIVATE_BUCKET'],
  },
  {
    title: 'כניסה לניהול (Google)', link: 'https://console.cloud.google.com/auth/clients',
    why: 'באתר החי נכנסים לניהול רק עם חשבון Google שמופיע ב-ADMIN_EMAILS.',
    names: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'ADMIN_EMAILS'],
  },
  { title: 'שאר ההגדרות', names: 'rest' },
];

const NAMED = new Set(SETUP_STEPS.flatMap((step) => (step.names === 'rest' ? [] : step.names)));

const VERCEL_ENV_PAGE = 'https://vercel.com/d?to=%2F%5Bteam%5D%2F%5Bproject%5D%2Fsettings%2Fenvironment-variables';

/**
 * A document of this repository as a link to it on GitHub, where Vercel says
 * which repository it built (its system variables); otherwise its path.
 */
function guideLink(file: string): string {
  const owner = process.env.VERCEL_GIT_REPO_OWNER ?? '';
  const slug = process.env.VERCEL_GIT_REPO_SLUG ?? '';
  const safe = /^[A-Za-z0-9_.-]+$/;
  if (process.env.VERCEL_GIT_PROVIDER === 'github' && safe.test(owner) && safe.test(slug)) {
    return `https://github.com/${owner}/${slug}/blob/HEAD/${file}`;
  }
  return file;
}

main();
