import 'server-only';
import { sql } from 'drizzle-orm';
import { adminDb, ensureAdminSchema, ensurePublicReadable, ensurePublicSchema, publicRead, publicWrite } from '@core/db/client';
import { databaseReadinessCached } from '@core/db/prepare';
import { env, ENV_VARS, isRequiredNow, SITE_URL_SOURCE_LABEL, type EnvVarMeta } from '@core/env';
import { fingerprint } from '@core/security/crypto';
import { storageHealth, storageLabel } from '@core/media/storage';
import { notificationBacklog } from '@core/integrations/notifications';
import { validateRegistry } from '@core/content/registry';
import { validateForms } from '@core/forms/registry';
import { findSettingsGaps } from '@core/content/settings';
import { maintenanceStatus } from '@core/jobs/maintenance';

/**
 * SYSTEM STATUS.
 *
 * The public `/api/health` answer is deliberately shallow — "ok" or not —
 * because a health endpoint should not tell a stranger which subsystem is
 * weak. The detailed report below is admin-only.
 *
 * The environment section answers a question a deployment panel cannot:
 * "does the *running server* see the variable I set?" — by reporting presence
 * and length, plus a short fingerprint for values that are not secrets. Never
 * the value.
 */

export type CheckStatus = 'ok' | 'warn' | 'down';

export interface Check {
  key: string;
  label: string;
  status: CheckStatus;
  detail: string;
  /** What the owner or maintainer should do. */
  action?: string;
  /** Where in the admin it is dealt with, when not the System screen itself. */
  href?: string;
  /** What the "needs attention" list says, when not `action`: the problem itself, with the steps a click away. */
  attention?: string;
  /** The link's words in the "needs attention" list, when not "to the System screen". */
  attentionAction?: string;
}

export interface EnvVarStatus extends EnvVarMeta {
  status: 'ok' | 'missing' | 'invalid';
  length: number;
  fingerprint?: string;
  detail: string;
}

export interface SystemReport {
  overall: CheckStatus;
  checks: Check[];
  env: EnvVarStatus[];
  generatedAt: string;
}

async function timed(fn: () => Promise<void>): Promise<{ ok: boolean; ms: number; error?: string }> {
  const start = Date.now();
  try {
    await fn();
    return { ok: true, ms: Date.now() - start };
  } catch (error) {
    return { ok: false, ms: Date.now() - start, error: (error as Error).message };
  }
}

export function envStatus(): EnvVarStatus[] {
  return ENV_VARS.map((meta) => {
    const raw = process.env[meta.name] ?? '';
    const value = raw.trim();
    const required = isRequiredNow(meta);

    // Not set, and on Vercel not needed: the address Vercel gave this
    // deployment is used, and the screen says which one.
    if (!value && meta.name === 'SITE_URL' && env.siteUrlSource.startsWith('vercel-')) {
      const resolved = env.SITE_URL;
      return {
        ...meta,
        status: 'ok',
        length: resolved.length,
        fingerprint: fingerprint(resolved),
        detail: `${SITE_URL_SOURCE_LABEL[env.siteUrlSource]}: ${resolved}`,
      };
    }

    if (!value) {
      return {
        ...meta,
        status: required ? 'missing' : 'ok',
        length: 0,
        detail: required ? 'חסר – נדרש בסביבה הנוכחית.' : 'לא הוגדר (אופציונלי).',
      };
    }
    if (meta.name === 'SESSION_SECRET' && value.length < 32) {
      return { ...meta, status: 'invalid', length: value.length, detail: 'קצר מדי – נדרשים 32 תווים לפחות.' };
    }
    // What the value *is* stays on the server. `echo` marks the handful of
    // variables where showing it helps and reveals nothing — the environment
    // name, the canonical URL, the CSP extras — and everything else is
    // reported as presence and length. A value that is not a secret also
    // carries a fingerprint, enough to compare two deployments without
    // carrying an endpoint or a connection string into an API response. A
    // secret does not: an unkeyed hash of it, however short, lets whoever can
    // read this report test guesses offline, and the schema promises a secret
    // is never fingerprinted openly.
    return {
      ...meta,
      status: 'ok',
      length: value.length,
      ...(meta.secret ? {} : { fingerprint: fingerprint(value) }),
      detail: meta.echo && !meta.secret
        ? `מוגדר: ${value.length > 60 ? `${value.slice(0, 60)}…` : value}`
        : `מוגדר · ${value.length} תווים`,
    };
  });
}

export async function runSystemReport(): Promise<SystemReport> {
  const checks: Check[] = [];

  const readCheck = await timed(async () => {
    await ensurePublicSchema();
    await publicRead().run(sql`SELECT 1`);
  });
  checks.push({
    key: 'public_read', label: 'מסד התוכן – קריאה',
    status: readCheck.ok ? 'ok' : 'down',
    detail: readCheck.error ?? `${readCheck.ms}ms`,
    action: readCheck.ok ? undefined : 'בדוק את CONTENT_DB_URL ואת טוקן הקריאה.',
  });

  const writeCheck = await timed(async () => {
    await ensurePublicSchema();
    await publicWrite().run(sql`SELECT 1`);
  });
  checks.push({
    key: 'public_write', label: 'מסד התוכן – כתיבה (פרסום)',
    status: writeCheck.ok ? 'ok' : 'down',
    detail: writeCheck.error ?? `${writeCheck.ms}ms`,
    action: writeCheck.ok ? undefined : 'בלי חיבור כתיבה אי אפשר לפרסם שינויים לאתר.',
  });

  const adminCheck = await timed(async () => {
    await ensureAdminSchema();
    await adminDb().run(sql`SELECT 1`);
  });
  checks.push({
    key: 'admin_db', label: 'מסד ניהול',
    status: adminCheck.ok ? 'ok' : 'down',
    detail: adminCheck.error ?? `${adminCheck.ms}ms`,
  });

  // Whether the databases were prepared (stamped, at the current schema, with
  // the starter content): a deployed site's first step, and the one a later
  // schema change brings back. On a developer's computer `npm run setup` does
  // it, and the System screen offers the button there too.
  if (env.APP_ENV !== 'development') {
    const databases = await databaseReadinessCached();
    if (databases.state !== 'ready') {
      checks.push({
        key: 'databases', label: databases.state === 'problem' ? 'מסדי הנתונים צריכים בדיקה' : 'מסדי הנתונים עוד לא הוכנו',
        status: databases.state === 'problem' ? 'down' : 'warn',
        detail: databases.state === 'problem' ? databases.problems.join(' ') : databases.steps.join(' '),
        action: databases.state === 'problem' ? 'לא בוצע שום שינוי. מי שמתחזק את האתר צריך לבדוק את כתובות המסדים.' : 'במסך מצב המערכת, לחצו ״הכנת מסדי הנתונים״.',
        attention: databases.state === 'problem' ? undefined : 'צעד ראשון לפני הכל: לחיצה אחת מכינה את המסדים וטוענת את תוכן ההתחלה.',
        attentionAction: databases.state === 'problem' ? undefined : 'להכנת המסדים',
        href: '/admin/system#databases',
      });
    }
  }

  const storage = await storageHealth();
  checks.push({
    key: 'storage', label: `אחסון קבצים · ${storageLabel()}`,
    status: storage.ok ? (env.isProd && !env.storageConfigured ? 'down' : 'ok') : env.isProd ? 'down' : 'warn',
    detail: storage.detail,
    action: storage.ok ? undefined : 'הגדר S3_ENDPOINT, מפתחות גישה ודלי ציבורי כדי לאפשר העלאת תמונות.',
    attention: storage.ok ? undefined : 'אי אפשר להעלות תמונות עד שאחסון הקבצים יוגדר. מי שמתחזק את האתר מגדיר אותו בהגדרות האירוח.',
  });

  checks.push({
    key: 'email', label: 'התראות במייל',
    status: env.emailConfigured ? 'ok' : 'warn',
    detail: !env.emailConfigured
      ? 'לא מוגדר – פניות נשמרות בממשק אך לא נשלחת התראה במייל.'
      : env.EMAIL_OVERRIDE_TO
        ? `מוגדר. כל ההתראות מופנות לכתובת הבדיקה ${env.EMAIL_OVERRIDE_TO} (EMAIL_OVERRIDE_TO), ולא לכתובת שבהגדרות האתר.`
        : env.EMAIL_DEFAULT_TO
          ? `מוגדר. כל עוד בהגדרות האתר אין "מייל לקבלת פניות" ואין מייל ציבורי, ההתראות נשלחות ל-${env.EMAIL_DEFAULT_TO}.`
          : 'מוגדר.',
    action: env.emailConfigured ? undefined : 'הגדר EMAIL_API_URL, EMAIL_API_KEY ו-EMAIL_FROM.',
    attention: env.emailConfigured ? undefined : 'פניות נשמרות בתיבת הפניות, אבל לא נשלחת התראה במייל. מי שמתחזק את האתר יכול להפעיל זאת בהגדרות האירוח.',
  });

  try {
    const backlog = await notificationBacklog();
    if (backlog.failed > 0) {
      checks.push({
        key: 'notifications', label: 'תור התראות',
        status: 'warn',
        detail: `${backlog.failed} התראות נכשלו ו-${backlog.pending} ממתינות.`,
        action: 'בדוק את הגדרות שירות המייל. הפניות עצמן נשמרו ואינן אבודות.',
      });
    }
  } catch { /* the admin DB check above already reported the real problem */ }

  // Whether retries and the retention windows actually happen — not whether
  // a secret is set, which says nothing about a scheduler calling with it.
  try {
    // A few runs, so one in progress right now does not hide how the last one ended.
    const maintenance = await maintenanceStatus(5);
    checks.push({
      key: 'maintenance', label: 'תחזוקה מתוזמנת',
      status: maintenance.assessment.status,
      detail: maintenance.assessment.detail,
      action: maintenance.assessment.action,
      href: '/admin/system#maintenance',
      attention: maintenance.assessment.detail,
    });
  } catch {
    checks.push({
      key: 'maintenance', label: 'תחזוקה מתוזמנת', status: 'warn',
      detail: 'לא ניתן לקרוא את תיעוד ריצות התחזוקה.',
      action: 'במסך מצב המערכת, ״מסדי הנתונים״: השלימו את מבנה מסד הניהול, ובדקו את בדיקת ״מסד ניהול״.',
      href: '/admin/system#maintenance',
    });
  }

  const registryProblems = validateRegistry();
  checks.push({
    key: 'content_types', label: 'הגדרות סוגי תוכן',
    status: registryProblems.length ? 'down' : 'ok',
    detail: registryProblems.length ? registryProblems.map((p) => `[${p.type}] ${p.message}`).join(' · ') : 'תקין.',
  });

  const formProblems = validateForms();
  checks.push({
    key: 'forms', label: 'הגדרות טפסים',
    status: formProblems.length ? 'down' : 'ok',
    detail: formProblems.length ? formProblems.join(' · ') : 'תקין.',
  });

  try {
    const gaps = await findSettingsGaps();
    if (gaps.length) {
      checks.push({
        key: 'settings', label: 'הגדרות האתר',
        status: 'warn',
        detail: `${gaps.length} פרטי הגדרה חשובים עדיין חסרים: ${gaps.map((g) => g.label).join(', ')}`,
        action: 'השלם אותם במסך ההגדרות כדי שהאתר יציג פרטים נכונים.',
      });
    }
  } catch { /* database already reported */ }

  for (const problem of env.problems) {
    checks.push({
      key: `env_${problem.name}`,
      label: `משתנה סביבה · ${problem.name}`,
      status: problem.level === 'error' ? 'down' : 'warn',
      detail: problem.message,
    });
  }

  const overall: CheckStatus = checks.some((c) => c.status === 'down')
    ? 'down'
    : checks.some((c) => c.status === 'warn')
      ? 'warn'
      : 'ok';

  return { overall, checks, env: envStatus(), generatedAt: new Date().toISOString() };
}

/** Shallow, public answer. Reveals nothing about which subsystem is weak. */
export async function publicHealth(): Promise<{ status: 'ok' | 'error' }> {
  try {
    await ensurePublicReadable();
    await publicRead().run(sql`SELECT 1`);
    return { status: 'ok' };
  } catch {
    return { status: 'error' };
  }
}
