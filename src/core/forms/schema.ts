import { z } from 'zod';
import type { Field } from '@core/content/fields';
import { fieldSchema, parseBoolean } from '@core/content/schema';
import { safeHref } from '@core/security/sanitize';
import { isCalendarValue, isPublicField, normalizeNumberInput } from './fields';
import type { FormDefinition } from './types';

/**
 * A submission, validated the way a public form means it.
 *
 * Text, e-mail, phone and single-choice fields are validated exactly as the
 * content engine validates them (`fieldSchema`), so one rule answers "is this
 * a phone number?" everywhere. The kinds whose meaning differs for a visitor
 * get their own rule here:
 *
 *   boolean      a checkbox. Absent or unticked is `false` — never the
 *                declared default — and a required one must be ticked.
 *   multiselect  a group of checkboxes. One value or many; duplicates dropped;
 *                stored in the order the options are declared; a required one
 *                needs at least one.
 *   number       typed as text and converted, then held to min, max, integer
 *                and step.
 *   date         a real calendar date (no 31 February), or date and time.
 *   url          an http(s) address. "www.example.co.il" is completed with
 *                https:// rather than refused.
 *
 * Every value is converted to the type it is stored as before it is checked,
 * so the inbox, the CSV and the e-mail see `true`, `3` and `["a","b"]`, not
 * the strings a browser posted.
 */

const UNSET = Symbol('unset');

function required(field: Field): string {
  return `${field.label} – שדה חובה`;
}

function invalid(field: Field): string {
  return field.required ? required(field) : `${field.label} – ערך לא תקין`;
}

function trimmed(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/** A string kind that may be left empty when the field is optional. */
function optionalString(field: Field, base: z.ZodType<string, string>): z.ZodTypeAny {
  if (field.required) {
    return z.preprocess(trimmed, z.string({ error: required(field) }).min(1, required(field)).pipe(base));
  }
  return z.preprocess(trimmed, z.union([z.literal(''), base], { error: invalid(field) })).default('');
}

/** A bare host such as `www.example.co.il` or `example.com/page`, typed without a scheme. */
const BARE_HOST = /^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?::\d+)?(?:[/?#].*)?$/u;

function completeUrl(value: string): string {
  return value && !/^[a-z][a-z0-9+.-]*:/i.test(value) && BARE_HOST.test(value) ? `https://${value}` : value;
}

function urlSchema(field: Field): z.ZodTypeAny {
  const message = `${field.label} – כתובת אתר לא תקינה (למשל https://example.co.il)`;
  const base = z
    .string({ error: invalid(field) })
    .max(500, `${field.label} – ארוך מדי`)
    .transform(completeUrl)
    .refine((value) => /^https?:\/\//i.test(value) && safeHref(value) !== null, message);
  return optionalString(field, base);
}

function booleanSchema(field: Field): z.ZodTypeAny {
  const base = z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === '') return false;
      const parsed = parseBoolean(value);
      return parsed === undefined ? UNSET : parsed;
    },
    z.boolean({ error: invalid(field) }),
  );
  return field.required ? base.refine((value) => value === true, `${field.label} – יש לסמן כדי להמשיך`) : base;
}

function multiselectSchema(field: Extract<Field, { kind: 'select' | 'multiselect' }>): z.ZodTypeAny {
  const order = field.options.map((option) => option.value);
  const list = z
    .array(z.string({ error: invalid(field) }).refine((value) => order.includes(value), `${field.label} – ערך לא מוכר`), { error: invalid(field) })
    .transform((values) => order.filter((value) => values.includes(value)));
  const checked = field.required
    ? list.refine((values) => values.length > 0, `${field.label} – יש לבחור לפחות אפשרות אחת`)
    : list;
  return z.preprocess((value) => {
    if (value === undefined || value === null || value === '') return [];
    return typeof value === 'string' ? [value] : value;
  }, checked);
}

function numberSchema(field: Extract<Field, { kind: 'number' }>): z.ZodTypeAny {
  const base = z.preprocess(normalizeNumberInput, fieldSchema(field));
  const { step } = field;
  if (!step || !(step > 0)) return base;
  const origin = field.min ?? 0;
  return base.refine((value: unknown) => {
    if (typeof value !== 'number') return true;
    const steps = (value - origin) / step;
    return Math.abs(steps - Math.round(steps)) < 1e-9;
  }, `${field.label} – הערך צריך להתקדם בקפיצות של ${step}`);
}

function dateSchema(field: Extract<Field, { kind: 'date' }>): z.ZodTypeAny {
  const withTime = Boolean(field.withTime);
  const base = z
    .string({ error: invalid(field) })
    .refine((value) => isCalendarValue(value, withTime), withTime ? `${field.label} – תאריך או שעה לא תקינים` : `${field.label} – תאריך לא תקין`);
  return optionalString(field, base);
}

/** The rule for one field, or null for a kind a public form does not offer. */
export function publicFieldSchema(field: Field): z.ZodTypeAny | null {
  if (!isPublicField(field)) return null;
  switch (field.kind) {
    case 'boolean': return booleanSchema(field);
    case 'multiselect': return multiselectSchema(field);
    case 'number': return numberSchema(field);
    case 'date': return dateSchema(field);
    case 'url': return urlSchema(field);
    default: return fieldSchema(field);
  }
}

/**
 * The whole submission. A kind `validateForms()` refuses is left out rather
 * than accepted as text: nothing a visitor posts under its name is stored.
 * Keys that are not fields of the form are dropped.
 */
export function formSchema(form: FormDefinition): z.ZodType<Record<string, unknown>> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const field of form.fields) {
    const schema = publicFieldSchema(field);
    if (schema) shape[field.name] = schema;
  }
  return z.object(shape, { error: 'חסרים פרטי הטופס.' }).strip() as unknown as z.ZodType<Record<string, unknown>>;
}

/**
 * `{ fieldName: hebrewMessage }`, one message per field. A problem with one of
 * several ticked options is reported on the field, where the form shows it.
 */
export function formErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? String(issue.path[0]) : '';
    if (key && !(key in out)) out[key] = issue.message;
  }
  return out;
}
