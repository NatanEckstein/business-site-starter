import { telHref } from '@core/util/phone';
import { A11Y_FEATURES, TEXT_SCALE, TEXT_LEVEL_MAX } from '@core/a11y/preferences';
import { settingsGroups, type SiteSettings } from './settings';

/**
 * WHAT THE ACCESSIBILITY STATEMENT SAYS, AND WHERE EACH PART COMES FROM.
 *
 * The statement at `/accessibility` is two things. The page the owner writes
 * (a `page` entry with the slug `accessibility`, created by the starter seed),
 * which carries the narrative. And the facts, built here from Settings →
 * נגישות on every request: the assessment status the owner chose, the checks
 * they ticked, known limitations, the date, and how to reach someone.
 *
 * The rule throughout: nothing claims more than is known. A status nobody set
 * reads "not yet assessed"; a contact nobody entered falls back to the
 * business's own phone and e-mail, and with none of those to the contact
 * form — never to a promise of details that are not on the page.
 */

export const STATEMENT_PATH = '/accessibility';
export const STATEMENT_TITLE = 'הצהרת נגישות';
export const STATEMENT_LEAD = 'מה נעשה כדי שהאתר יהיה נוח לשימוש לכל אדם, מה עדיין לא מושלם, ולמי לפנות כשמשהו לא עובד.';

/** The narrative the starter seed writes, and the page shows when none was written. */
export const STATEMENT_BODY = `## המחויבות שלנו

חשוב לנו שכל אדם יוכל להשתמש באתר בנוחות, כולל אנשים עם מוגבלות ואנשים שגולשים בעזרת טכנולוגיה מסייעת: קורא מסך, הגדלת תצוגה או ניווט במקלדת בלבד.

נגישות היא חלק מהעבודה השוטפת על האתר. כשמתגלה קושי, אנחנו מתקנים אותו, ונשמח לשמוע עליו מכם.`;

export type Conformance = SiteSettings['accessibility']['conformance'];

/**
 * The status line, in the owner's words as chosen in Settings. Only "full"
 * names conformance, and only because the owner said a full check was made.
 */
export function statementStatus(conformance: Conformance | undefined): { title: string; text: string } {
  switch (conformance) {
    case 'full':
      return {
        title: 'האתר נבדק ונמצא תואם',
        text: 'האתר נבדק ונמצא תואם להנחיות הנגישות לתוכן אינטרנט (WCAG) ברמה AA, כפי שנדרש בתקן הישראלי ת״י 5568.',
      };
    case 'partial':
      return {
        title: 'האתר נבדק, ויש פערים ידועים',
        text: 'האתר נבדק מול הנחיות הנגישות לתוכן אינטרנט (WCAG) ברמה AA, כפי שנדרש בתקן הישראלי ת״י 5568. בבדיקה נמצאו פערים, והם מפורטים בהמשך העמוד ונמצאים בטיפול.',
      };
    default:
      return {
        title: 'האתר טרם נבדק בבדיקת התאמה מלאה',
        text: 'האתר נבנה עם התאמות נגישות מובנות, שמפורטות בהמשך. בדיקת התאמה מלאה מול התקן הישראלי ת״י 5568 טרם בוצעה.',
      };
  }
}

/**
 * Measures every site built on this base has, whatever its content. Keep the
 * list in step with the site shell (`src/app/(site)/layout.tsx`): a measure
 * removed there must be removed here, or the statement says something untrue.
 */
export function builtInMeasures(toolbar: boolean): string[] {
  const measures = [
    toolbar
      ? 'קישור "דילוג לתוכן הראשי" בתחילת כל עמוד, ומיד אחריו מעבר מהיר להתאמות הנגישות.'
      : 'קישור "דילוג לתוכן הראשי" בתחילת כל עמוד.',
    'מסגרת בולטת סביב כל רכיב שאליו מגיעים במקלדת.',
    'שפת העמוד וכיוון הכתיבה מוגדרים, כך שקוראי מסך מקריאים את הטקסט בעברית ובכיוון הנכון.',
    'כיבוד הגדרות המכשיר להפחתת תנועה ולניגודיות מוגברת.',
  ];
  return measures;
}

/** What the toolbar offers, in words, for the statement. Empty when it is switched off. */
export function toolbarDescription(toolbar: boolean): string[] {
  if (!toolbar) return [];
  const largest = TEXT_SCALE[String(TEXT_LEVEL_MAX)];
  return [`הגדלה והקטנה של הטקסט, עד ${largest}%`, ...A11Y_FEATURES.map((feature) => feature.label), 'איפוס כל ההתאמות בלחיצה אחת'];
}

/** The labels of the checks the owner ticked, in the order Settings lists them. */
export function performedChecks(values: string[] | undefined): string[] {
  const field = settingsGroups.find((group) => group.key === 'accessibility')?.fields.find((f) => f.name === 'checks');
  const options = field && 'options' in field ? field.options : [];
  const chosen = new Set(values ?? []);
  return options.filter((option) => chosen.has(option.value)).map((option) => option.label);
}

export interface StatementContact {
  /** Where the details came from — the accessibility contact, the old free-text field, the business, or the form. */
  source: 'coordinator' | 'legacy' | 'business' | 'form';
  name?: string;
  /** Free text from the field Settings used to have. */
  text?: string;
  phone?: { href: string; display: string };
  email?: string;
}

/**
 * Who a visitor reaches about accessibility. The dedicated contact first; the
 * free-text contact older sites filled in; the business's own phone and
 * e-mail; and, with none of those, the contact form, which every site has.
 */
export function statementContact(settings: Pick<SiteSettings, 'accessibility' | 'legal' | 'contact'>): StatementContact {
  const a11y = settings.accessibility ?? ({} as Partial<SiteSettings['accessibility']>);
  const name = a11y.coordinatorName?.trim();
  const phone = a11y.coordinatorPhone?.trim();
  const email = a11y.coordinatorEmail?.trim();
  const phoneLink = (value: string | undefined, display?: string) => {
    const href = telHref(value);
    return href ? { href, display: display?.trim() || value!.trim() } : undefined;
  };

  if (name || phone || email) {
    return { source: 'coordinator', name: name || undefined, phone: phoneLink(phone), email: email || undefined };
  }
  const legacy = settings.legal?.accessibilityContact?.trim();
  if (legacy) return { source: 'legacy', text: legacy };

  const business = settings.contact ?? ({} as Partial<SiteSettings['contact']>);
  const businessPhone = phoneLink(business.phone, business.phoneDisplay);
  const businessEmail = business.email?.trim();
  if (businessPhone || businessEmail) return { source: 'business', phone: businessPhone, email: businessEmail || undefined };
  return { source: 'form' };
}

/**
 * A date for the statement, in the Israeli day.month.year form. Accepts the
 * `YYYY-MM-DD` a date field stores and an ISO timestamp; anything else, or
 * nothing, gives null and the line is left out.
 */
export function formatStatementDate(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  if (!text) return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const date = new Date(dateOnly ? `${text}T12:00:00Z` : text);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('he-IL', {
    day: 'numeric', month: 'numeric', year: 'numeric', timeZone: dateOnly ? 'UTC' : 'Asia/Jerusalem',
  }).format(date);
}
