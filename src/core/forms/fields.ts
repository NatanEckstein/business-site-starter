import type { Field, FieldKind } from '@core/content/fields';
import type { FormDefinition } from './types';

/**
 * WHAT A PUBLIC FORM MAY ASK.
 *
 * A form declares its fields with the same `Field` type as a content type, but
 * a visitor is not an editor: no file uploads, no nested lists, no rich-text
 * editor, nothing that points at entries of the site. The kinds below are the
 * ones the rendered form, the server-side validation, storage, the inbox and
 * the notification e-mail all understand — each with a real control, never a
 * text box standing in for something else.
 *
 * Anything else is refused by `validateForms()` (`npm run site:check`) with the
 * reason and the kind to use instead. This module is plain data and functions
 * with no server import, so the form component reads the same contract the
 * server enforces.
 */
export const PUBLIC_FIELD_KINDS = [
  'text', 'textarea', 'email', 'phone', 'url', 'number', 'boolean', 'select', 'multiselect', 'date',
] as const;

export type PublicFieldKind = (typeof PUBLIC_FIELD_KINDS)[number];

export function isPublicField(field: Field): boolean {
  return (PUBLIC_FIELD_KINDS as readonly string[]).includes(field.kind);
}

/** Why each kind is kept out of public forms, and what to use instead. */
const NOT_PUBLIC: Record<Exclude<FieldKind, PublicFieldKind>, string> = {
  richtext: 'עורך טקסט עשיר מיועד לממשק הניהול. לטקסט חופשי בטופס השתמשו ב-textarea.',
  media: 'העלאת קבצים מגולשים אינה נתמכת בטופס הציבורי.',
  gallery: 'העלאת קבצים מגולשים אינה נתמכת בטופס הציבורי.',
  link: 'שדה קישור (טקסט וכתובת) מיועד לממשק הניהול. לכתובת אתר השתמשו ב-url.',
  list: 'רשימה חוזרת של שדות אינה נתמכת בטופס הציבורי. פרקו אותה לשדות נפרדים.',
  group: 'קבוצת שדות מקוננת אינה נתמכת בטופס הציבורי. הגדירו את השדות ישירות בטופס.',
  relation: 'קישור לפריטי תוכן מיועד לממשק הניהול. לבחירה מתוך רשימה השתמשו ב-select או multiselect.',
  json: 'שדה JSON מיועד לממשק הניהול בלבד.',
  slug: 'כתובת (slug) מיועדת לממשק הניהול. לטקסט קצר השתמשו ב-text.',
  color: 'בורר צבע מיועד לממשק הניהול. לבחירה מתוך רשימה השתמשו ב-select.',
  icon: 'בחירת אייקון מיועדת לממשק הניהול.',
  destination: 'יעד ניווט מיועד לממשק הניהול. לכתובת אתר השתמשו ב-url.',
};

/**
 * Names the form posts beside its fields when it is sent without JavaScript —
 * and, for the honeypot and the consents, with it too. A field may not use one
 * of them: two inputs of the same name would make a visitor's answer and the
 * platform's own value indistinguishable.
 */
export const FORM_POST_FIELDS = {
  /** The signed render token (`issueFormToken`). */
  token: '_token',
  /** The page the form was on, so a browser without JavaScript is sent back to it. */
  returnTo: '_return',
  /** The trap only a bot fills in. Named to tempt one; Netlify reads the same name. */
  honeypot: 'website',
  consent: 'consent',
  marketing: 'marketing',
} as const;

/** The value a ticked checkbox posts. */
export const CHECKED_VALUE = 'yes';

/**
 * Element ids the answer to a form posted without JavaScript lands on: the
 * thank-you panel, or the summary of what to fix. The redirect names one as
 * its fragment, so the browser scrolls to it and starts keyboard navigation
 * there.
 */
export function formResultAnchor(formKey: string, sent: boolean): string {
  return sent ? `${formKey}-sent` : `${formKey}-problems`;
}

const FIELD_NAME = /^\p{L}[\p{L}\p{N}_-]*$/u;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

/**
 * The longest value each text-like kind accepts. The same numbers the server
 * validates against (`@core/content/schema`), so the browser stops a visitor at
 * the limit instead of letting them type past it and be told afterwards.
 */
export function maxLengthFor(field: Field): number | undefined {
  switch (field.kind) {
    case 'text': return field.maxLength ?? 400;
    case 'textarea': return field.maxLength ?? 4000;
    case 'email': return 200;
    case 'phone': return 40;
    case 'url': return 500;
    default: return undefined;
  }
}

/**
 * The phone shape the server accepts, written for the browser's `pattern`
 * attribute (compiled with the `v` flag, where parentheses and the hyphen must
 * be escaped inside a class).
 */
export const PHONE_INPUT_PATTERN = '[0-9+\\(\\)\\-\\s]{6,}';

/**
 * A number as a visitor types it: surrounding spaces, and thousands written
 * the way they are written here ("5,000"), are fine. Any other comma is left
 * for the check to refuse rather than guessed at.
 */
export function normalizeNumberInput(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text;
}

/** Whether a stored date or date-time is a real one, not merely the right shape. */
export function isCalendarValue(value: string, withTime: boolean): boolean {
  if (!(withTime ? ISO_DATETIME : ISO_DATE).test(value)) return false;
  const [year, month, day] = value.slice(0, 10).split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;
  if (!withTime) return true;
  const [hour, minute, second = 0] = value.slice(11).split(':').map(Number) as [number, number, number?];
  return hour <= 23 && minute <= 59 && second <= 59;
}

// ── Values as the form holds them ───────────────────────────────────────────

/**
 * What the rendered form keeps for one field: the text in a box, the state of
 * a checkbox, the options ticked in a group. Numbers and dates stay text while
 * the visitor types; the server converts them.
 */
export type FormInputValue = string | boolean | string[];
export type FormInputValues = Record<string, FormInputValue>;

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && item !== '');
  return typeof value === 'string' && value !== '' ? [value] : [];
}

/** The value a field starts with: its declared default, or empty. */
export function initialInputValue(field: Field): FormInputValue {
  const fallback = (field as { default?: unknown }).default;
  switch (field.kind) {
    case 'boolean':
      return fallback === true;
    case 'multiselect':
      return stringList(fallback).filter((value) => field.options.some((option) => option.value === value));
    case 'number':
      return typeof fallback === 'number' && Number.isFinite(fallback) ? String(fallback) : '';
    default:
      return typeof fallback === 'string' ? fallback : '';
  }
}

/**
 * The values a form opens with: the declared defaults, replaced by what the
 * visitor already typed when the page is shown again after a submission the
 * server refused — each kept only when it has the shape its field holds.
 */
export function initialFormValues(form: FormDefinition, typed?: FormInputValues): FormInputValues {
  const out: FormInputValues = {};
  for (const field of form.fields) {
    if (!isPublicField(field)) continue;
    const start = initialInputValue(field);
    const kept = typed?.[field.name];
    if (kept === undefined) out[field.name] = start;
    else if (field.kind === 'boolean') out[field.name] = kept === true;
    else if (field.kind === 'multiselect') out[field.name] = stringList(kept);
    else out[field.name] = typeof kept === 'string' ? kept : start;
  }
  return out;
}

// ── The structural check ────────────────────────────────────────────────────

function reservedName(form: FormDefinition, name: string): string | null {
  if (name.startsWith('_') || name.startsWith('$')) return 'שמות שמתחילים ב-_ או ב-$ שמורים למערכת';
  if (name === 'form-name') return 'השם form-name שמור לשירות הטפסים של Netlify';
  if (name === FORM_POST_FIELDS.honeypot && form.antiSpam?.honeypot !== false) {
    return `השם ${name} שמור לשדה המלכודת של הטופס. בחרו שם אחר, למשל company_site`;
  }
  if (name === FORM_POST_FIELDS.consent && form.consent) return `השם ${name} שמור לתיבת האישור של הטופס`;
  if (name === FORM_POST_FIELDS.marketing && form.consent?.marketingLabel) return `השם ${name} שמור לאישור הדיוור של הטופס`;
  return null;
}

/**
 * Everything wrong with a form's fields as a public form, in Hebrew: a kind a
 * visitor cannot be asked for, a name the form already uses for something
 * else, options a choice cannot be made from, a default the field would
 * refuse. Run by `validateForms()`, so `npm run site:check` fails on it.
 */
export function publicFieldProblems(form: FormDefinition): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const say = (field: Field, message: string) => problems.push(`[${form.key}] השדה "${field.name}" (${field.label}): ${message}`);

  for (const field of form.fields) {
    if (!FIELD_NAME.test(field.name)) say(field, 'שם השדה חייב להתחיל באות, בלי רווחים (אותיות, ספרות, _ ו--).');
    if (seen.has(field.name)) say(field, 'שם השדה מופיע בטופס פעמיים.');
    seen.add(field.name);
    const reserved = reservedName(form, field.name);
    if (reserved) say(field, `${reserved}.`);
    if (!field.label?.trim()) say(field, 'לשדה אין תווית. הגולש וההתראה במייל צריכים אותה.');

    if (!isPublicField(field)) {
      say(field, `סוג השדה ${field.kind} אינו נתמך בטופס ציבורי. ${NOT_PUBLIC[field.kind as keyof typeof NOT_PUBLIC] ?? ''}`.trim());
      continue;
    }
    if (field.showWhen) say(field, 'הצגה מותנית (showWhen) אינה נתמכת בטופס ציבורי: הטופס חייב לעבוד גם בלי JavaScript.');
    if (field.hidden) say(field, 'שדה מוסתר (hidden) אינו נתמך בטופס ציבורי: גולש לא יכול למלא אותו.');

    switch (field.kind) {
      case 'select':
      case 'multiselect': {
        if (field.options.length === 0) say(field, 'אין לשדה אפשרויות לבחירה.');
        const values = field.options.map((option) => option.value);
        if (values.some((value) => typeof value !== 'string' || value === '')) say(field, 'לכל אפשרות צריך ערך שאינו ריק.');
        if (new Set(values).size !== values.length) say(field, 'שתי אפשרויות או יותר משתמשות באותו ערך.');
        const defaults = field.kind === 'multiselect' ? stringList(field.default) : typeof field.default === 'string' && field.default ? [field.default] : [];
        if (defaults.some((value) => !values.includes(value))) say(field, 'ערך ברירת המחדל אינו אחת מהאפשרויות.');
        if (field.kind === 'select' && Array.isArray(field.default)) say(field, 'לבחירה יחידה יש ברירת מחדל אחת, לא רשימה.');
        break;
      }
      case 'number': {
        if (field.min !== undefined && field.max !== undefined && field.min > field.max) say(field, 'המינימום גדול מהמקסימום.');
        if (field.step !== undefined && !(field.step > 0)) say(field, 'הצעד (step) חייב להיות מספר חיובי.');
        if (field.default !== undefined) {
          const outside = (field.min !== undefined && field.default < field.min) || (field.max !== undefined && field.default > field.max);
          if (!Number.isFinite(field.default) || outside) say(field, 'ערך ברירת המחדל מחוץ לטווח המותר.');
        }
        break;
      }
      case 'date':
        if (field.default && !isCalendarValue(field.default, Boolean(field.withTime))) {
          say(field, field.withTime ? 'ברירת המחדל חייבת להיות תאריך ושעה כמו 2026-01-31T09:30.' : 'ברירת המחדל חייבת להיות תאריך כמו 2026-01-31.');
        }
        break;
      case 'text':
      case 'textarea':
        if (field.pattern) {
          try {
            new RegExp(field.pattern);
          } catch {
            say(field, 'התבנית (pattern) אינה ביטוי רגולרי תקין.');
          }
        }
        break;
      default:
        break;
    }
  }
  return problems;
}
