import type { Field } from '@core/content/fields';
import type { FormDefinition } from './types';

/**
 * A SUBMISSION, AS A PERSON READS IT.
 *
 * What is stored is machine data — `{ "topic": "quote", "services":
 * ["design","build"], "existingCustomer": true }`. The owner reads it in the
 * inbox and in the notification e-mail, where it must say "הנושא: בקשת הצעת
 * מחיר", "השירותים: תכנון ועיצוב, ביצוע", "אני כבר לקוח/ה: כן".
 *
 * Labels come from the form definition as it is now. A submission is kept for
 * years and a form changes in the meantime, so a stored value is never dropped
 * for want of a field: a key the form no longer declares is shown under its
 * own name and marked as removed, and an option that no longer exists is
 * shown as the value that was stored.
 *
 * Plain strings out, nothing escaped: every caller renders text — React, or
 * the e-mail, which escapes each value itself.
 */

export interface PresentedField {
  /** The key in the stored data. */
  name: string;
  /** The field's label, or the key itself for a field the form no longer has. */
  label: string;
  /** The value on one line. */
  text: string;
  /** The value as lines: one per chosen option, one per line of a long text. */
  lines: string[];
  kind: Field['kind'] | 'unknown';
  /** The form no longer declares this field (or the form itself is gone). */
  removed: boolean;
  /** Nothing was entered. A `false` answer is an answer, not empty. */
  empty: boolean;
}

export interface PresentOptions {
  /** BCP 47 locale for numbers and dates. Default `he-IL`. */
  locale?: string;
}

const YES = 'כן';
const NO = 'לא';

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
}

function formatNumber(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale).format(value);
  } catch {
    return String(value);
  }
}

/** `2026-10-17` → `17.10.2026`; with a time, `17.10.2026, 09:30` — as written, with no time zone applied. */
function formatDate(value: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!match) return value;
  const [, y, m, d, hh, mm] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh ?? 0), Number(mm ?? 0)));
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric',
      ...(hh !== undefined ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
    }).format(date);
  } catch {
    return value;
  }
}

function optionLabel(field: Field, value: string): string {
  if (field.kind !== 'select' && field.kind !== 'multiselect') return value;
  return field.options.find((option) => option.value === value)?.label ?? value;
}

/** Anything a field the form no longer knows may hold, as text. */
function genericLines(value: unknown, locale: string): string[] {
  if (typeof value === 'boolean') return [value ? YES : NO];
  if (typeof value === 'number') return [formatNumber(value, locale)];
  if (typeof value === 'string') return value.split(/\r?\n/);
  if (Array.isArray(value)) return value.flatMap((item) => genericLines(item, locale));
  try {
    return [JSON.stringify(value)];
  } catch {
    return [String(value)];
  }
}

function fieldLines(field: Field | undefined, value: unknown, locale: string): string[] {
  if (!field) return genericLines(value, locale);
  switch (field.kind) {
    case 'boolean': {
      const on = value === true || value === 'true';
      return [on ? (field.onLabel ?? YES) : (field.offLabel ?? NO)];
    }
    case 'select':
      return [optionLabel(field, String(value))];
    case 'multiselect':
      return (Array.isArray(value) ? value : [value]).map((item) => optionLabel(field, String(item)));
    case 'number': {
      if (typeof value !== 'number') return genericLines(value, locale);
      const text = formatNumber(value, locale);
      return [field.unit ? `${text} ${field.unit}` : text];
    }
    case 'date':
      return typeof value === 'string' ? [formatDate(value, locale)] : genericLines(value, locale);
    default:
      return genericLines(value, locale);
  }
}

/** One value as text, for one field (or for none, when the field was removed). */
export function formatFieldValue(field: Field | undefined, value: unknown, options: PresentOptions = {}): { text: string; lines: string[] } {
  if (isEmpty(value)) return { text: '', lines: [] };
  const lines = fieldLines(field, value, options.locale ?? 'he-IL');
  const multiline = field?.kind === 'textarea' || (!field && typeof value === 'string' && value.includes('\n'));
  return { text: lines.join(multiline ? '\n' : ', '), lines };
}

/**
 * Every stored value of a submission, in the order the form declares its
 * fields, then the keys it no longer declares, in the order they were stored.
 */
export function presentSubmission(
  form: FormDefinition | undefined,
  data: Record<string, unknown>,
  options: PresentOptions = {},
): PresentedField[] {
  const declared = form?.fields ?? [];
  const out: PresentedField[] = [];
  const present = (name: string, field: Field | undefined) => {
    const value = data[name];
    const { text, lines } = formatFieldValue(field, value, options);
    out.push({
      name,
      label: field?.label?.trim() || name,
      text,
      lines,
      kind: field?.kind ?? 'unknown',
      removed: !field,
      empty: isEmpty(value),
    });
  };
  for (const field of declared) {
    if (Object.prototype.hasOwnProperty.call(data, field.name)) present(field.name, field);
  }
  for (const name of Object.keys(data)) {
    if (!declared.some((field) => field.name === name)) present(name, undefined);
  }
  return out;
}

/** Hebrew note shown beside the label of a field the form no longer has. */
export const REMOVED_FIELD_NOTE = 'שדה שהוסר מהטופס';
