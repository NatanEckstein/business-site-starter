import 'server-only';
import { sql } from 'drizzle-orm';
import { adminDb, ensureAdminSchema, ensurePublicReadable, publicRead } from '@core/db/client';
import * as pub from '@core/db/schema/public';
import { env } from '@core/env';
import { allContentTypes } from './registry';
import { objectSchema } from './schema';
import { getAdminSettings, settingsGroups } from './settings';
import { evaluateSetup } from './setup';
import { siteSettingsDefaults } from '@site/settings';
import { validateForms } from '@core/forms/registry';
import { forms } from '@site/forms';

/**
 * LAUNCH READINESS — is this site ready to be shown to search engines?
 *
 * The owner can edit and publish from the first minute; nothing here blocks
 * that. What waits for readiness is the launch itself: turning off "hide the
 * site from Google" (Settings → הופעה בגוגל). A new site starts hidden, the
 * dashboard shows this list, and the server refuses the switch while a
 * blocking item is open — so a site with "שם העסק" as its name, no way to
 * reach the business, or a form that cannot reach the inbox is not indexed.
 *
 * Every check says what is wrong in the owner's words and links to the place
 * where it is fixed. Non-blocking items are recommendations.
 */

export interface ReadinessCheck {
  key: string;
  label: string;
  ok: boolean;
  /** An open blocking item prevents launch. */
  blocking: boolean;
  detail: string;
  href?: string;
}

export interface Readiness {
  /** No blocking item is open. */
  ready: boolean;
  /** The site is visible to search engines (`seo.noindexSite` is off). */
  launched: boolean;
  checks: ReadinessCheck[];
}

export interface ReadinessInput {
  settingsGaps: Array<{ groupLabel: string; label: string; href: string }>;
  homePublished: boolean;
  contactPublished: boolean;
  privacyPublished: boolean;
  invalidEntries: Array<{ type: string; label: string; title: string }>;
  formProblems: string[];
  inboxReachable: boolean;
  emailConfigured: boolean;
  deploymentProblems: string[];
  launched: boolean;
}

/** The decision itself, pure, so every case is tested without a database. */
export function evaluateReadiness(input: ReadinessInput): Readiness {
  const checks: ReadinessCheck[] = [
    {
      key: 'settings', label: 'פרטי העסק ודרך ליצירת קשר', blocking: true,
      ok: input.settingsGaps.length === 0,
      detail: input.settingsGaps.length === 0
        ? 'שם העסק, דרך ליצירת קשר וההופעה בגוגל מולאו.'
        : `חסר: ${input.settingsGaps.map((gap) => `${gap.groupLabel} – ${gap.label}`).join(', ')}.`,
      href: input.settingsGaps[0]?.href ?? '/admin/setup',
    },
    {
      key: 'home', label: 'דף הבית פורסם', blocking: true, ok: input.homePublished,
      detail: input.homePublished ? 'דף הבית מופיע באתר.' : 'דף הבית עדיין לא פורסם, והמבקרים רואים עמוד ריק.',
      href: '/admin/content/home',
    },
    {
      key: 'content', label: 'התוכן שפורסם תקין', blocking: true, ok: input.invalidEntries.length === 0,
      detail: input.invalidEntries.length === 0
        ? 'כל מה שפורסם עומד בדרישות השדות.'
        : `פריטים שפורסמו ואינם עומדים בדרישות השדות (למשל שדה חובה ריק): ${input.invalidEntries.map((item) => `${item.label} „${item.title}”`).join(', ')}. יש לפתוח, לתקן ולפרסם שוב.`,
      href: input.invalidEntries[0] ? `/admin/content/${input.invalidEntries[0].type}` : undefined,
    },
    {
      key: 'form', label: 'טופס הפניות מגיע לתיבת הפניות', blocking: true,
      ok: input.formProblems.length === 0 && input.inboxReachable,
      detail: !input.inboxReachable
        ? 'אין חיבור למסד הניהול, ולכן פניות לא יישמרו. יש לבדוק את מצב המערכת.'
        : input.formProblems.length
          ? `הגדרת הטופס שגויה: ${input.formProblems.join(' · ')}`
          : 'פניות מהאתר נשמרות בתיבת הפניות.',
      href: input.inboxReachable ? '/admin/inbox' : '/admin/system',
    },
    {
      key: 'deployment', label: 'הגדרות השרת', blocking: true, ok: input.deploymentProblems.length === 0,
      detail: input.deploymentProblems.length === 0 ? 'אין בעיות פתוחות בהגדרות השרת.' : input.deploymentProblems.join(' · '),
      href: '/admin/system',
    },
    {
      key: 'email', label: 'התראה במייל על פנייה חדשה', blocking: false, ok: input.emailConfigured,
      detail: input.emailConfigured
        ? 'כל פנייה חדשה נשלחת גם למייל.'
        : 'שירות המייל לא הוגדר. הפניות נשמרות בתיבת הפניות, אבל לא תגיע התראה במייל. מי שמתחזק את האתר יכול להפעיל זאת בהגדרות האירוח.',
      href: '/admin/system',
    },
    {
      key: 'contact', label: 'עמוד יצירת הקשר פורסם', blocking: false, ok: input.contactPublished,
      detail: input.contactPublished ? 'עמוד יצירת הקשר מופיע עם הטקסט שלך.' : 'העמוד מוצג עם כותרת כללית. מומלץ לכתוב פסקת פתיחה ולפרסם.',
      href: '/admin/content/contact',
    },
    {
      key: 'privacy', label: 'מדיניות פרטיות פורסמה', blocking: false, ok: input.privacyPublished,
      detail: input.privacyPublished ? 'יש עמוד מדיניות פרטיות באתר.' : 'אתר שאוסף פניות צריך מדיניות פרטיות. יש טיוטה מוכנה בעמודים – יש להתאים אותה לעסק ולפרסם.',
      href: '/admin/content/page',
    },
  ];
  return { ready: checks.every((check) => check.ok || !check.blocking), launched: input.launched, checks };
}

async function publishedSlugs(type: string): Promise<Set<string>> {
  await ensurePublicReadable();
  const rows = await publicRead().select({ slug: pub.entries.slug }).from(pub.entries).where(sql`${pub.entries.type} = ${type}`);
  return new Set(rows.map((row) => row.slug));
}

/** Every published entry checked against its content type as the code declares it now. */
async function findInvalidPublished(): Promise<ReadinessInput['invalidEntries']> {
  await ensurePublicReadable();
  const out: ReadinessInput['invalidEntries'] = [];
  for (const definition of allContentTypes()) {
    const rows = await publicRead().select().from(pub.entries).where(sql`${pub.entries.type} = ${definition.name}`);
    const schema = objectSchema(definition.fields);
    for (const row of rows) {
      let data: unknown = {};
      try { data = JSON.parse(row.data); } catch { /* invalid either way */ }
      if (!schema.safeParse(data).success) out.push({ type: definition.name, label: definition.label.singular, title: row.title });
    }
  }
  return out;
}

export async function launchReadiness(): Promise<Readiness> {
  const settings = await getAdminSettings();
  const gaps = evaluateSetup(settings as unknown as Record<string, Record<string, unknown>>, settingsGroups, siteSettingsDefaults).gaps;
  const [homes, contacts, pages, invalidEntries, inboxReachable] = await Promise.all([
    publishedSlugs('home').catch(() => new Set<string>()),
    publishedSlugs('contact').catch(() => new Set<string>()),
    publishedSlugs('page').catch(() => new Set<string>()),
    findInvalidPublished().catch(() => []),
    ensureAdminSchema().then(() => adminDb().run(sql`SELECT 1`)).then(() => true, () => false),
  ]);
  return evaluateReadiness({
    settingsGaps: gaps,
    homePublished: homes.size > 0,
    contactPublished: contacts.size > 0,
    privacyPublished: pages.has('privacy'),
    invalidEntries,
    formProblems: [...validateForms(), ...(forms.length === 0 ? ['לא הוגדר אף טופס באתר.'] : [])],
    inboxReachable,
    emailConfigured: env.emailConfigured,
    deploymentProblems: env.problems.filter((problem) => problem.level === 'error').map((problem) => `${problem.name}: ${problem.message}`),
    launched: !settings.seo?.noindexSite,
  });
}
