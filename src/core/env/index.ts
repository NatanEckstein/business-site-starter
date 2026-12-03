import { envSchema, ENV_VARS, type EnvVarMeta, type RawEnv } from './schema';
import { sanitizeEnvValue } from './sanitize';
import { configuredSiteUrl, resolveSiteUrl, SITE_URL_SOURCE_LABEL, type SiteUrlSource } from './site-url';

/**
 * Validated environment. Import `env` — never `process.env` — anywhere outside
 * this module, so every security-relevant decision is auditable in one place.
 * (The edge proxy, which cannot import it, reads the site address through
 * `./site-url`, the same rule this module applies.)
 *
 * Values pasted into a hosting panel are repaired by `sanitizeEnvValue`
 * (`./sanitize`) before they are validated.
 */

export { sanitizeEnvValue, SITE_URL_SOURCE_LABEL };
export type { SiteUrlSource };

function readRaw(): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const key of Object.keys(envSchema.shape)) {
    const value = sanitizeEnvValue(process.env[key], key);
    if (value !== '') out[key] = value;
  }
  // On Vercel an unset SITE_URL is the address Vercel gave this deployment
  // (`./site-url`). Anywhere else it stays unset and the development default
  // applies, which production refuses.
  if (out.SITE_URL === undefined) {
    const fromHost = configuredSiteUrl(process.env);
    if (fromHost) out.SITE_URL = fromHost;
  }
  // NODE_ENV is set by the runtime and must not be sanitized away.
  out.NODE_ENV = process.env.NODE_ENV ?? 'development';
  // A production runtime that forgot APP_ENV is treated as production, not as
  // a developer machine: the alternative is a live site with password login
  // and rate limits switched off because one variable was not copied.
  if (!out.APP_ENV && out.NODE_ENV === 'production') out.APP_ENV = 'production';
  return out;
}

export interface StartupProblem {
  level: 'error' | 'warning';
  name: string;
  message: string;
}

export interface AppEnv extends RawEnv {
  isProd: boolean;
  isPreview: boolean;
  isDev: boolean;
  /** Lower-cased admin allow-list. */
  adminEmails: string[];
  /** True only outside production AND with a usable password hash. */
  passwordLoginEnabled: boolean;
  /** A password hash is set but is not one `npm run hash:password` produced. */
  passwordHashMalformed: boolean;
  googleConfigured: boolean;
  /** Where SITE_URL came from: set explicitly, given by Vercel, or the development default. */
  siteUrlSource: SiteUrlSource;
  storageConfigured: boolean;
  emailConfigured: boolean;
  /**
   * The test-only reference form and its page (`QA_FIXTURES=on`). Only on a
   * developer's computer or in CI: never in production, on a hosted
   * deployment, or on a preview at a public address.
   */
  qaFixtures: boolean;
  /** Problems found at load time, surfaced in the admin System screen. */
  problems: StartupProblem[];
}

/**
 * Parse the environment. A malformed value in a variable that has a safe
 * fallback (an optional one, or one with a development default) is reported
 * as a problem and treated as absent: one bad optional value must not take
 * the public site down. Only a value with no safe fallback throws.
 */
function parseRaw(problems: StartupProblem[]): RawEnv {
  const input = readRaw();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parsed = envSchema.safeParse(input);
    if (parsed.success) return parsed.data;
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? '')))];
    const fatal: string[] = [];
    for (const name of names) {
      const issue = parsed.error.issues.find((item) => String(item.path[0] ?? '') === name);
      const meta = ENV_VARS.find((item) => item.name === name);
      if (!name || !(name in input) || name === 'APP_ENV' || name === 'NODE_ENV') {
        fatal.push(`${name || '(env)'}: ${issue?.message ?? 'ערך לא תקין'}`);
        continue;
      }
      problems.push({
        level: 'error',
        name,
        message: `הערך שהוגדר אינו תקין (${issue?.message ?? 'ערך לא תקין'}), ולכן הוא לא בשימוש.${meta ? ` ${meta.help}` : ''}`,
      });
      delete input[name];
    }
    if (fatal.length) {
      // Never "probably fine": fail loudly, with the variable names, and
      // without printing any value.
      throw new Error(`תצורת הסביבה אינה תקינה:\n  - ${fatal.join('\n  - ')}`);
    }
  }
  throw new Error('תצורת הסביבה אינה תקינה.');
}

/**
 * Database settings that would let the public website write, or leak the
 * write credential (adopted from the engine this template shares its history
 * with). Production only: locally both databases are files.
 */
export function publicDatabaseProblems(raw: Pick<RawEnv, 'CONTENT_DB_URL' | 'CONTENT_DB_READ_TOKEN' | 'CONTENT_DB_WRITE_TOKEN' | 'ADMIN_DB_URL' | 'ADMIN_DB_AUTH_TOKEN'>): StartupProblem[] {
  const problems: StartupProblem[] = [];
  for (const name of ['CONTENT_DB_URL', 'ADMIN_DB_URL'] as const) {
    try {
      if (new URL(raw[name]).searchParams.has('authToken')) {
        problems.push({ level: 'error', name, message: 'הכתובת כוללת טוקן (?authToken=). הסר את הטוקן מהכתובת והגדר אותו במשתנה הטוקן המתאים, כדי שחיבור הקריאה של האתר לא יקבל הרשאת כתיבה.' });
      }
    } catch { /* an unreadable URL fails when the database is opened */ }
  }
  if (!/^(?:libsql|https?|wss?):/i.test(raw.CONTENT_DB_URL)) return problems;
  if (raw.CONTENT_DB_READ_TOKEN && raw.CONTENT_DB_READ_TOKEN === raw.CONTENT_DB_WRITE_TOKEN) {
    problems.push({ level: 'error', name: 'CONTENT_DB_READ_TOKEN', message: 'טוקן הקריאה של מסד התוכן זהה לטוקן הכתיבה, ולכן החיבור שהאתר קורא דרכו יכול גם לכתוב. הפק טוקן נפרד לקריאה בלבד: turso db tokens create <db> --read-only.' });
  }
  if (raw.ADMIN_DB_AUTH_TOKEN && [raw.CONTENT_DB_READ_TOKEN, raw.CONTENT_DB_WRITE_TOKEN].includes(raw.ADMIN_DB_AUTH_TOKEN)) {
    problems.push({ level: 'error', name: 'ADMIN_DB_AUTH_TOKEN', message: 'הטוקן של מסד הניהול זהה לאחד הטוקנים של מסד התוכן. כל מסד צריך טוקן משלו.' });
  }
  return problems;
}

function isFileUrl(value: string): boolean {
  return value.startsWith('file:');
}

function build(options: { strict: boolean } = { strict: true }): AppEnv {
  const problems: StartupProblem[] = [];
  const raw = parseRaw(problems);
  const isProd = raw.APP_ENV === 'production';
  const adminEmails = raw.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  // The shape `npm run hash:password` prints. Anything else can never match a
  // password, so it switches the form off instead of failing every attempt as
  // a wrong password.
  const hasPasswordHash = isPasswordHash(raw.ADMIN_PASSWORD_HASH);
  const googleConfigured = Boolean(raw.GOOGLE_CLIENT_ID && raw.GOOGLE_CLIENT_SECRET);
  const siteUrlSource = resolveSiteUrl(process.env).source;
  const storageConfigured = Boolean(
    raw.S3_ENDPOINT && raw.S3_ACCESS_KEY_ID && raw.S3_SECRET_ACCESS_KEY && raw.S3_PUBLIC_BUCKET,
  );
  const emailConfigured = Boolean(raw.EMAIL_API_URL && raw.EMAIL_API_KEY && raw.EMAIL_FROM);

  // Where the host says which deployment this is (Vercel does, in VERCEL_ENV),
  // that statement is the platform's, not a value someone pasted: a Vercel
  // preview or production deployment is on the internet whatever APP_ENV says.
  const hostEnvironment = hostedDeployment();

  // This key signs CSRF and form tokens, seals the no-JavaScript form outcome
  // and keys the IP hashes. Its development default is published in this
  // repository, so a deployment on the internet — production, a preview, which
  // is reachable by anyone and the one with password sign-in, and anything the
  // host says it deployed — must not run with it: such a process does not
  // start, and the deployment check reports it with everything else instead
  // of stopping at it.
  if ((isProd || raw.APP_ENV === 'preview' || hostEnvironment) && raw.SESSION_SECRET.startsWith('development-only')) {
    const message = 'לא הוגדר SESSION_SECRET (או שהוגדר ערך ברירת המחדל של פיתוח). הגדר בסביבה ערך אקראי משלו: 40 תווים (אותיות וספרות) ממחולל סיסמאות, או הפלט של openssl rand -hex 32. לבנייה מקומית הגדר APP_ENV=development.';
    if (options.strict) throw new Error(`SESSION_SECRET: ${message}`);
    problems.push({ level: 'error', name: 'SESSION_SECRET', message });
  }

  // APP_ENV is the one switch every security decision reads, so where the host
  // says which deployment this is, the two must agree. A disagreement fails
  // the deployment check (and with it `npm run build`) instead of quietly
  // deciding the policy: `APP_ENV=development` pasted from `.env.example` into
  // the live site turned password sign-in on, let rate limiting be switched
  // off and accepted the published development secret — with a warning nobody
  // reads in a build log that passed.
  if (hostEnvironment === 'production' && !isProd) {
    problems.push({
      level: 'error',
      name: 'APP_ENV',
      message: `זו פריסת ה-Production של Vercel, אבל APP_ENV=${raw.APP_ENV}: כניסה בסיסמה הייתה פעילה אם הוגדרה, והבדיקות של פרודקשן (Google בלבד, אחסון אמיתי, https, הגבלת קצב) לא היו נאכפות. הגדר APP_ENV=production בסביבת Production בלבד (docs/DEPLOY.md, שלב 7).`,
    });
  }
  if (hostEnvironment === 'preview' && isProd) {
    problems.push({
      level: 'error',
      name: 'APP_ENV',
      message: 'זו פריסת Preview של Vercel, אבל APP_ENV=production. בדרך כלל זה אומר שמשתני הפרודקשן (מסדי הנתונים והסודות) הוגדרו לכל הסביבות, וכל ענף שנדחף רץ מול הנתונים האמיתיים ועם הסודות שלהם. הגדר לסביבת Preview מסדים וסודות משלה ו-APP_ENV=preview, ובטל את הסימון של Preview במשתני הפרודקשן (docs/DEPLOY.md, שלב 10).',
    });
  }
  if (hostEnvironment === 'preview' && raw.APP_ENV === 'development') {
    problems.push({
      level: 'error',
      name: 'APP_ENV',
      message: 'זו פריסת Preview של Vercel, אבל APP_ENV=development – מצב שמיועד למחשב של מפתח בלבד. פריסה שפתוחה לאינטרנט רצה כ-APP_ENV=preview, עם SESSION_SECRET משלה (docs/DEPLOY.md, שלב 10).',
    });
  }

  // DISABLE_RATE_LIMIT and QA_FIXTURES exist for automated tests, which run on
  // a developer's computer or in CI: a development run, or a preview build
  // served at a loopback address (CI's browser journeys). Anywhere a visitor
  // can reach — production, a hosted deployment, a preview at a public address,
  // the one environment with password sign-in — they are ignored, so a value
  // copied from a test setup can never switch off the brute-force limits.
  const testSwitchesHonoured = !isProd && !hostEnvironment && (raw.APP_ENV === 'development' || isLoopbackUrl(raw.SITE_URL));
  if (!isProd && !testSwitchesHonoured) {
    if (raw.DISABLE_RATE_LIMIT) {
      problems.push({ level: 'warning', name: 'DISABLE_RATE_LIMIT', message: 'הגבלת הקצב נשארת פעילה בפריסה שפתוחה לאינטרנט; המשתנה מיועד לבדיקות אוטומטיות במחשב מקומי או ב-CI ומתעלמים ממנו כאן. מומלץ למחוק אותו.' });
    }
    if (raw.QA_FIXTURES === 'on') {
      problems.push({ level: 'warning', name: 'QA_FIXTURES', message: 'דפי הבדיקה כבויים בפריסה שפתוחה לאינטרנט; המשתנה מיועד לבדיקות אוטומטיות במחשב מקומי או ב-CI ומתעלמים ממנו כאן. מומלץ למחוק אותו.' });
    }
  }

  if (isProd) {
    for (const problem of publicDatabaseProblems(raw)) problems.push(problem);
    for (const name of CREDENTIAL_URLS) {
      if (isCleartextUrl(raw[name])) {
        problems.push({
          level: 'error',
          name,
          message: 'הכתובת אינה מוצפנת (http:// או ws://), ולכן הטוקן או המפתח שנשלחים אליה עוברים ברשת גלויה. השתמש בכתובת https://, wss:// או libsql:// של השירות.',
        });
      }
    }
    if (isFileUrl(raw.CONTENT_DB_URL) || isFileUrl(raw.ADMIN_DB_URL)) {
      problems.push({
        level: process.env.VERCEL ? 'error' : 'warning',
        name: isFileUrl(raw.CONTENT_DB_URL) ? 'CONTENT_DB_URL' : 'ADMIN_DB_URL',
        message: process.env.VERCEL
          ? 'בפריסה ל-Vercel אין דיסק קבוע, ולכן מסד בקובץ מקומי (file:) יאבד כל שינוי. הקם שני מסדים ב-Turso והגדר את הכתובות והטוקנים שלהם (docs/DEPLOY.md).'
          : 'מסד בקובץ מקומי (file:) מתאים רק לשרת יחיד שרץ ברציפות ושומר את הדיסק. מסלול הפריסה המתועד הוא Turso (docs/DEPLOY.md).',
      });
    }
    if (raw.S3_PRIVATE_BUCKET && raw.S3_PRIVATE_BUCKET === raw.S3_PUBLIC_BUCKET) {
      problems.push({ level: 'error', name: 'S3_PRIVATE_BUCKET', message: 'הדלי הפרטי זהה לדלי הציבורי, ולכן קבצים "פרטיים" היו נגישים לכל מי שיש לו את הכתובת. הגדר דלי נפרד שאינו ציבורי, או מחק את המשתנה.' });
    }
    if (adminEmails.length === 0) {
      problems.push({ level: 'error', name: 'ADMIN_EMAILS', message: 'לא הוגדרה אף כתובת מנהל, ולכן אי אפשר להיכנס לניהול.' });
    }
    if (!googleConfigured) {
      problems.push({ level: 'error', name: 'GOOGLE_CLIENT_ID', message: 'בפרודקשן ההתחברות לניהול היא דרך Google בלבד, וההגדרות שלה חסרות.' });
    }
    if (hasPasswordLoginRisk(raw)) {
      problems.push({ level: 'warning', name: 'ADMIN_PASSWORD_HASH', message: 'הוגדרה סיסמת פיתוח בפרודקשן. היא מנוטרלת אוטומטית, אך מומלץ למחוק אותה.' });
    }
    if (!storageConfigured) {
      problems.push({ level: 'error', name: 'S3_ENDPOINT', message: 'לא הוגדר אחסון קבצים. בפרודקשן אי אפשר להעלות תמונות בלי אחסון אמיתי.' });
    }
    if (raw.SITE_URL.startsWith('http://')) {
      problems.push({
        level: 'error',
        name: 'SITE_URL',
        message: siteUrlSource === 'default'
          ? 'לא הוגדר SITE_URL. בפריסה מחוץ ל-Vercel הגדר את כתובת ה-https של האתר. ב-Vercel הכתובת נלקחת אוטומטית מ-VERCEL_PROJECT_PRODUCTION_URL; אם היא חסרה, ודא שהאפשרות "Automatically expose System Environment Variables" פעילה בהגדרות הפרויקט (Settings → Environment Variables), או הגדר SITE_URL.'
          : 'כתובת האתר חייבת להיות https בפרודקשן.',
      });
    }
    if (raw.DISABLE_RATE_LIMIT) {
      problems.push({ level: 'warning', name: 'DISABLE_RATE_LIMIT', message: 'הגבלת הקצב לא מכובדת בפרודקשן; המשתנה מתעלם.' });
    }
    if (raw.QA_FIXTURES === 'on') {
      problems.push({ level: 'warning', name: 'QA_FIXTURES', message: 'דפי הבדיקה כבויים תמיד בפרודקשן; המשתנה מתעלם. מומלץ למחוק אותו.' });
    }
    if (!raw.CRON_SECRET) {
      problems.push({
        level: 'error',
        name: 'CRON_SECRET',
        message: 'בלי CRON_SECRET המשימה המתוזמנת לא רצה: התראות מייל שנכשלו לא נשלחות שוב, פניות שנמחקו וספאם לא נמחקים לפי מדיניות השמירה, והיומנים גדלים בלי הגבלה. הגדר בסביבה ערך אקראי משלו (40 תווים, אותיות וספרות, ממחולל סיסמאות, או openssl rand -hex 32); ב-Vercel התזמון ב-vercel.json ישלח אותו בעצמו.',
      });
    }
    if (raw.TRUSTED_PROXY_COUNT === 0) {
      problems.push({
        level: 'warning',
        name: 'TRUSTED_PROXY_COUNT',
        message: 'האפליקציה מוגדרת כחשופה ישירות, ולכן אי אפשר לזהות את כתובת המבקר. הגבלת הקצב עדיין פועלת אך משותפת לכל המבקרים. מומלץ להעמיד CDN או load balancer ולהגדיר 1.',
      });
    }
  }

  // A redirect meant for a test environment, left on in production, would send
  // every enquiry's notification somewhere the owner does not read.
  if (isProd && raw.EMAIL_OVERRIDE_TO) {
    problems.push({
      level: 'warning',
      name: 'EMAIL_OVERRIDE_TO',
      message: 'בפרודקשן כל התראות המייל מופנות לכתובת הבדיקה שב-EMAIL_OVERRIDE_TO, ולא לכתובת שבהגדרות האתר. המשתנה מיועד לסביבת בדיקות; מחק אותו בפרודקשן.',
    });
  }

  if (raw.CLIENT_IP_HEADER && raw.CLIENT_IP_HEADER !== 'x-forwarded-for' && raw.TRUSTED_PROXY_COUNT === 0) {
    problems.push({
      level: 'warning',
      name: 'CLIENT_IP_HEADER',
      message: 'הוגדרה כותרת לכתובת המבקר, אבל TRUSTED_PROXY_COUNT=0 אומר שאין שרת לפני האפליקציה, ולכן מתעלמים ממנה. הגדר 1 אם השרת שלפני האפליקציה כותב את הכותרת.',
    });
  }

  if (!isProd && raw.ADMIN_PASSWORD_HASH && !hasPasswordHash) {
    problems.push({
      level: 'warning',
      name: 'ADMIN_PASSWORD_HASH',
      message: 'הערך אינו hash תקין, ולכן הכניסה בסיסמה כבויה. הפק אותו מחדש עם npm run hash:password והדבק את כל השורה שמתחילה ב-scrypt:.',
    });
  }

  // Vercel serves every deployment over https at an address of its own; a
  // loopback SITE_URL there is the development default that was never
  // replaced. Production already refuses an http SITE_URL outright.
  if (!isProd && process.env.VERCEL && isLoopbackUrl(raw.SITE_URL)) {
    problems.push({
      level: 'warning',
      name: 'SITE_URL',
      message: 'בפריסה הזו SITE_URL מצביע על המחשב המקומי (ברירת המחדל של פיתוח). קישורים קנוניים, מפת האתר וכתובת החזרה של Google יצביעו עליו, ועוגיות הכניסה אינן מסומנות Secure. הגדר את כתובת ה-https שבה הפריסה נפתחת.',
    });
  }

  // A preview reached only at its deployment URL gets a new address with every
  // deployment: it works, but nothing that points at it lasts.
  if (siteUrlSource === 'vercel-deployment') {
    problems.push({
      level: 'warning',
      name: 'SITE_URL',
      message: 'לא הוגדר SITE_URL, ולפריסה הזו אין כתובת ענף קבועה (היא לא נוצרה מענף Git), ולכן נלקחה הכתובת הזמנית של הפריסה עצמה. הכתובת משתנה בכל פריסה: קישורים קנוניים, קישורים במיילים וכתובת החזרה של Google יפסיקו לעבוד בפריסה הבאה. פרוס מענף Git או הגדר SITE_URL.',
    });
  }

  if (raw.APP_ENV === 'preview' && raw.SITE_URL.startsWith('http://') && !isLoopbackUrl(raw.SITE_URL)) {
    problems.push({
      level: 'warning',
      name: 'SITE_URL',
      message: 'סביבת ה-preview מוגשת בלי https: עוגיות הכניסה לא מסומנות Secure, אין HSTS, והסיסמה עוברת ברשת גלויה. הגדר כתובת https.',
    });
  }

  return {
    ...raw,
    // Rate limiting can never actually be disabled where visitors can reach it.
    DISABLE_RATE_LIMIT: testSwitchesHonoured ? raw.DISABLE_RATE_LIMIT : false,
    isProd,
    isPreview: raw.APP_ENV === 'preview',
    isDev: raw.APP_ENV === 'development',
    adminEmails,
    passwordLoginEnabled: !isProd && hasPasswordHash,
    passwordHashMalformed: Boolean(raw.ADMIN_PASSWORD_HASH) && !hasPasswordHash,
    googleConfigured,
    siteUrlSource,
    storageConfigured,
    emailConfigured,
    qaFixtures: testSwitchesHonoured && raw.QA_FIXTURES === 'on',
    problems,
  };
}

/**
 * The deployment the host says this is, when it says so: a Vercel preview or
 * production deployment. `vercel dev` on a developer's computer reports
 * `development` and is not one.
 */
function hostedDeployment(): 'production' | 'preview' | null {
  const value = sanitizeEnvValue(process.env.VERCEL_ENV, 'VERCEL_ENV');
  return value === 'production' || value === 'preview' ? value : null;
}

/**
 * Addresses that carry a credential to a service. In production each must be
 * encrypted in transit, or the token, key or password crosses the network in
 * plain text. A loopback address (a database on the same machine) never leaves
 * it.
 */
const CREDENTIAL_URLS = ['CONTENT_DB_URL', 'ADMIN_DB_URL', 'EMAIL_API_URL', 'S3_ENDPOINT'] as const;

function isCleartextUrl(value: string | undefined): boolean {
  return Boolean(value && /^(?:http|ws):/i.test(value) && !isLoopbackUrl(value));
}

const PASSWORD_HASH = /^scrypt:[A-Za-z0-9+/]{16,}={0,2}:[A-Za-z0-9+/]{16,}={0,2}$/;

function isPasswordHash(value: string | undefined): boolean {
  return Boolean(value && PASSWORD_HASH.test(value));
}

function isLoopbackUrl(value: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname);
  } catch {
    return false;
  }
}

function hasPasswordLoginRisk(raw: RawEnv): boolean {
  return Boolean(raw.ADMIN_PASSWORD_HASH);
}

let cached: AppEnv | null = null;

export const env: AppEnv = new Proxy({} as AppEnv, {
  get(_t, prop: string) {
    cached ??= build();
    return (cached as unknown as Record<string, unknown>)[prop];
  },
  has(_t, prop: string) {
    cached ??= build();
    return prop in (cached as object);
  },
  ownKeys() {
    cached ??= build();
    return Reflect.ownKeys(cached as object);
  },
  getOwnPropertyDescriptor(_t, prop) {
    cached ??= build();
    return Reflect.getOwnPropertyDescriptor(cached as object, prop);
  },
});

/**
 * The environment as the deployment check sees it: every problem listed, none
 * thrown, so `npm run env:check:deploy` can say everything that is missing at
 * once. The running application uses `env`, which refuses to start on the
 * one fatal case instead.
 */
export function diagnoseEnvironment(): AppEnv {
  return build({ strict: false });
}

/** Test helper: force the next access to re-read `process.env`. */
export function resetEnvCache(): void {
  cached = null;
}

/**
 * Whether a variable must be set in this environment. One rule for the System
 * screen and `npm run env:check`, so the build gate and the admin never
 * disagree.
 */
export function isRequiredNow(meta: EnvVarMeta, current: Pick<AppEnv, 'CONTENT_DB_URL' | 'ADMIN_DB_URL' | 'isProd'> = env): boolean {
  // A database kept in a local file needs no token.
  if (meta.name === 'CONTENT_DB_READ_TOKEN' || meta.name === 'CONTENT_DB_WRITE_TOKEN') {
    if (isFileUrl(current.CONTENT_DB_URL)) return false;
  }
  if (meta.name === 'ADMIN_DB_AUTH_TOKEN' && isFileUrl(current.ADMIN_DB_URL)) return false;
  return meta.importance === 'required' || (meta.importance === 'production' && current.isProd);
}

/**
 * Throws when a production deployment is missing something critical. Called by
 * `scripts/env-check.ts` and by the admin System screen, so a broken
 * deployment is reported rather than discovered by a visitor.
 */
export function assertDeployable(): void {
  const errors = env.problems.filter((p) => p.level === 'error');
  if (errors.length) {
    throw new Error(
      `הפריסה אינה מוכנה לפרודקשן:\n${errors.map((e) => `  - ${e.name}: ${e.message}`).join('\n')}`,
    );
  }
}

export { ENV_VARS };
export type { EnvVarMeta, RawEnv };
