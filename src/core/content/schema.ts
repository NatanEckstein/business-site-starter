import { z } from 'zod';
import type { Field } from './fields';
import type { ContentTypeDefinition, EntrySeo } from './types';
import { sanitizeHtml, safeHref } from '@core/security/sanitize';

/**
 * Field definitions → Zod schema.
 *
 * This is the only validator in the system: the admin form, the REST API and
 * the seed script all go through it, so there is exactly one answer to "is this
 * entry valid?". Sanitisation happens here too, on the way in, so nothing
 * unsafe is ever stored.
 */

/**
 * Ceiling for the two places an editor can store free-form JSON: a `json` field
 * and an entry's `structuredData`. Both are escape hatches, and an escape hatch
 * with no size is a way to fill the database one request at a time. 32 KB is
 * far more than any legitimate structured-data block or advanced setting.
 */
const MAX_JSON_BYTES = 32 * 1024;

function withinJsonLimit(value: unknown): boolean {
  if (value == null) return true;
  try {
    return JSON.stringify(value).length <= MAX_JSON_BYTES;
  } catch {
    // Circular or otherwise unserialisable: it cannot be stored either.
    return false;
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Entry ids as `newId('ent')` mints them — the only shape a relation may point at. */
export const ENTRY_ID_PATTERN = /^ent_[0-9a-f]{32}$/;

/**
 * A boolean that means what it says.
 *
 * `z.coerce.boolean()` is `Boolean(value)`, so the string `"false"` — which is
 * what a query string, a CLI flag or a hand-written API call sends — becomes
 * `true`, and a page marked `noindex: "false"` is quietly hidden from Google.
 * Only the spellings a person would write are accepted; anything else is a
 * validation error rather than a guess.
 */
const TRUE_WORDS = new Set(['true', '1', 'yes', 'on']);
const FALSE_WORDS = new Set(['false', '0', 'no', 'off']);

export function parseBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1 ? true : value === 0 ? false : undefined;
  if (typeof value === 'string') {
    const word = value.trim().toLowerCase();
    if (TRUE_WORDS.has(word)) return true;
    if (FALSE_WORDS.has(word)) return false;
  }
  return undefined;
}

const UNSET = Symbol('unset');

function booleanSchema(message: string, fallback?: boolean): z.ZodType<boolean | undefined> {
  const schema = z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === '') return fallback;
      const parsed = parseBoolean(value);
      return parsed === undefined ? UNSET : parsed;
    },
    z.boolean({ error: message }).optional(),
  );
  // `.default()` is what runs for a key that is absent from the object; the
  // preprocess above covers the key being present but empty.
  return (fallback === undefined ? schema : schema.default(fallback)) as unknown as z.ZodType<boolean | undefined>;
}

function optionalize<T extends z.ZodTypeAny>(schema: T, field: Field) {
  return field.required ? schema : schema.optional();
}

/**
 * The message for a value that is missing outright, or arrives as the wrong
 * type.
 *
 * Zod's own wording is English — "Invalid input: expected string, received
 * undefined" — and it is exactly what a visitor sees when a required field
 * never reaches the server, because a type failure happens before any `.min()`
 * or `.regex()` message can apply. Every base type therefore carries its own
 * Hebrew wording; the specific messages below still win whenever a value is
 * present but wrong.
 */
function typeError(field: Field): { error: string } {
  return { error: field.required ? `${field.label} – שדה חובה` : `${field.label} – ערך לא תקין` };
}

/** A string that is allowed to be empty when the field is not required. */
function stringField(field: Field, base: z.ZodString): z.ZodTypeAny {
  if (field.required) return base.min(1, `${field.label} – שדה חובה`);
  return z.union([base, z.literal('')], typeError(field)).default('');
}

export function fieldSchema(field: Field): z.ZodTypeAny {
  switch (field.kind) {
    case 'text':
    case 'textarea': {
      let base = z.string(typeError(field)).trim();
      if (field.minLength) base = base.min(field.minLength, `${field.label} – לפחות ${field.minLength} תווים`);
      if (field.pattern) base = base.regex(new RegExp(field.pattern), field.patternMessage ?? `${field.label} – המבנה אינו תקין`);
      base = base.max(field.maxLength ?? (field.kind === 'textarea' ? 4000 : 400), `${field.label} – ארוך מדי`);
      return stringField(field, base);
    }
    case 'email': {
      const base = z.string(typeError(field)).trim().toLowerCase().email(`${field.label} – כתובת מייל לא תקינה`).max(200);
      return stringField(field, base);
    }
    case 'phone': {
      const base = z
        .string(typeError(field))
        .trim()
        .max(40)
        .regex(/^[+0-9()\-\s]{6,}$/, `${field.label} – מספר טלפון לא תקין`);
      return stringField(field, base);
    }
    case 'url':
    case 'destination': {
      const base = z
        .string(typeError(field))
        .trim()
        .max(500)
        .refine((v) => safeHref(v) !== null, `${field.label} – כתובת לא תקינה או לא בטוחה`);
      return stringField(field, base);
    }
    case 'color': {
      const base = z.string(typeError(field)).trim().regex(/^#[0-9a-fA-F]{6}$/, `${field.label} – נדרש קוד צבע כמו ‎#1a2b3c`);
      return stringField(field, base);
    }
    case 'icon': {
      const base = z.string(typeError(field)).trim().max(40).regex(/^[a-z0-9-]*$/, `${field.label} – שם אייקון לא תקין`);
      return stringField(field, base);
    }
    case 'slug': {
      const base = z
        .string(typeError(field))
        .trim()
        .toLowerCase()
        .max(120)
        .regex(SLUG_PATTERN, `${field.label} – אותיות אנגליות קטנות, ספרות ומקפים בלבד`);
      return stringField(field, base);
    }
    case 'richtext': {
      const base = z.string(typeError(field)).max(field.maxLength ?? 200_000);
      return field.required ? base.min(1, `${field.label} – שדה חובה`) : base.default('');
    }
    case 'number': {
      let base = z.number(typeError(field));
      if (field.integer) base = base.int(`${field.label} – נדרש מספר שלם`);
      if (field.min !== undefined) base = base.min(field.min, `${field.label} – לא פחות מ-${field.min}`);
      if (field.max !== undefined) base = base.max(field.max, `${field.label} – לא יותר מ-${field.max}`);
      const coerced = z.preprocess(
        (v) => (v === '' || v === null || v === undefined ? undefined : typeof v === 'string' ? Number(v) : v),
        field.required ? base : base.nullish(),
      );
      return coerced;
    }
    case 'boolean':
      return booleanSchema(`${field.label} – ערך לא תקין`, field.default ?? false);
    case 'select': {
      const values = field.options.map((o) => o.value);
      const base = z.string(typeError(field)).refine((v) => values.includes(v), `${field.label} – ערך לא מוכר`);
      return stringField(field, base as unknown as z.ZodString);
    }
    case 'multiselect': {
      const values = field.options.map((o) => o.value);
      return z
        .array(z.string().refine((v) => values.includes(v), `${field.label} – ערך לא מוכר`), typeError(field))
        .max(values.length)
        .default([]);
    }
    case 'date': {
      const pattern = field.withTime ? ISO_DATETIME : ISO_DATE;
      const base = z.string(typeError(field)).trim().regex(pattern, `${field.label} – תאריך לא תקין`);
      return stringField(field, base);
    }
    case 'media':
      return optionalize(z.string(typeError(field)).trim().max(80).nullable(), field).nullable().default(null);
    case 'gallery':
      return z.array(z.string().trim().max(80)).max(field.maxItems ?? 60).default([]);
    case 'link': {
      const shape = z.object({
        label: z.string().trim().max(120).default(''),
        href: z
          .string()
          .trim()
          .max(500)
          .refine((v) => v === '' || safeHref(v) !== null, `${field.label} – קישור לא תקין`)
          .default(''),
      });
      return field.required
        ? z.object(shape.shape, typeError(field))
          .refine((v) => v.href !== '' && v.label !== '', `${field.label} – נדרשים טקסט וקישור`)
        : shape.default({ label: '', href: '' });
    }
    case 'list': {
      const item = objectSchema(field.of);
      let arr = z.array(item);
      if (field.minItems) arr = arr.min(field.minItems, `${field.label} – לפחות ${field.minItems} פריטים`);
      arr = arr.max(field.maxItems ?? 200, `${field.label} – יותר מדי פריטים`);
      return arr.default([]);
    }
    case 'group':
      return objectSchema(field.of).default(() => ({}) as Record<string, unknown>);
    case 'relation': {
      // Shape only: whether the target exists, and is of the declared type, is
      // checked by the repository, which is the only place that can look.
      const id = z.string().trim().regex(ENTRY_ID_PATTERN, `${field.label} – מזהה פריט לא תקין`);
      return field.many
        ? z.array(id, typeError(field)).max(field.maxItems ?? 50, `${field.label} – יותר מדי פריטים מקושרים`).default([])
        : z.preprocess((value) => (value === '' ? null : value), id.nullable()).default(null);
    }
    case 'json':
      return z
        .unknown()
        .refine(withinJsonLimit, `${field.label} – המבנה גדול מדי (עד 32KB)`)
        .nullable()
        .default(field.default ?? null);
    default:
      return z.unknown();
  }
}

export function objectSchema(
  fields: Field[],
  /** Hebrew wording for a payload that is missing or is not an object at all. */
  missingMessage = 'חסרים שדות התוכן.',
): z.ZodType<Record<string, unknown>> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const field of fields) shape[field.name] = fieldSchema(field);
  // Unknown keys are dropped rather than rejected: a field removed from a
  // definition must not make every existing entry unsaveable.
  return z.object(shape, { error: missingMessage }).strip() as unknown as z.ZodType<Record<string, unknown>>;
}

export const seoSchema: z.ZodType<EntrySeo> = z.object({
  title: z.string().trim().max(120).optional(),
  description: z.string().trim().max(320).optional(),
  ogImageId: z.string().trim().max(80).nullable().optional(),
  noindex: booleanSchema('ערך לא תקין עבור noindex'),
  canonical: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === '' || safeHref(v) !== null, 'כתובת קנונית לא תקינה')
    .optional(),
  structuredData: z
    .record(z.string(), z.unknown())
    .refine(withinJsonLimit, 'הנתונים המובנים גדולים מדי (עד 32KB)')
    .nullable()
    .optional(),
}) as unknown as z.ZodType<EntrySeo>;

/** Schema for the full entry payload accepted by the admin API. */
export function entrySchema(definition: ContentTypeDefinition) {
  return z.object({
    // Every limit carries its own message. Without one, Zod falls back to the
    // schema-level wording, and an editor who typed a 500-character title is
    // told the title is missing — an error that sends them looking in the wrong
    // place is worse than no error at all.
    slug: definition.kind === 'singleton'
      ? z.string().optional()
      : z.string({ error: 'נדרשת כתובת (slug)' }).trim().toLowerCase()
        .min(1, 'נדרשת כתובת (slug)')
        .max(120, 'הכתובת ארוכה מדי – עד 120 תווים')
        .regex(SLUG_PATTERN, 'אותיות אנגליות קטנות, ספרות ומקפים בלבד'),
    title: z.string({ error: 'נדרשת כותרת' }).trim()
      .min(1, 'נדרשת כותרת')
      .max(300, 'הכותרת ארוכה מדי – עד 300 תווים'),
    data: objectSchema(definition.fields, 'חסר תוכן לפריט.'),
    seo: seoSchema.optional(),
    // `status` is deliberately absent: an entry's state is the result of the
    // publish and unpublish actions, never a field a save can set.
    sortOrder: z.coerce.number().int().optional(),
    featured: booleanSchema('ערך לא תקין עבור featured'),
  });
}

export type EntryInput = z.infer<ReturnType<typeof entrySchema>>;

/**
 * Sanitise validated data in place: rich text is stored as Markdown but any
 * raw HTML inside it is reduced to the safe subset before it reaches the
 * database, so a compromised editor session cannot store a payload.
 */
export function sanitizeData(fields: Field[], data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const field of fields) {
    const value = out[field.name];
    if (value == null) continue;
    if (field.kind === 'richtext' && typeof value === 'string') {
      out[field.name] = value.includes('<') ? sanitizeHtml(value) : value;
    } else if (field.kind === 'list' && Array.isArray(value)) {
      out[field.name] = value.map((item) =>
        item && typeof item === 'object' ? sanitizeData(field.of, item as Record<string, unknown>) : item,
      );
    } else if (field.kind === 'group' && typeof value === 'object') {
      out[field.name] = sanitizeData(field.of, value as Record<string, unknown>);
    }
  }
  return out;
}

/** Turn a Zod error into `{ fieldPath: hebrewMessage }` for the admin form. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.join('.');
    if (!(path in out)) out[path] = issue.message;
  }
  return out;
}
