/**
 * THE FIELD SYSTEM.
 *
 * A content type is a list of field definitions. From that single declaration
 * the platform derives, with no further code:
 *   • the Zod schema used to validate writes (API and admin alike),
 *   • the admin editing form, including labels, help text and inline guidance,
 *   • the list columns, search and ordering,
 *   • the default SEO values,
 *   • the shape the site layer reads when rendering.
 *
 * Two rules keep this working:
 *   1. Definitions are **plain data**. No functions, no class instances — they
 *      are serialised from server components into the admin client form.
 *   2. Every user-facing string is Hebrew and written for a non-technical
 *      owner. `help` is not optional decoration; it is how the person editing
 *      the site knows what to type.
 */

export type FieldKind =
  | 'text' | 'textarea' | 'richtext' | 'number' | 'boolean'
  | 'select' | 'multiselect' | 'date' | 'media' | 'gallery'
  | 'link' | 'list' | 'group' | 'relation' | 'color' | 'icon'
  | 'slug' | 'email' | 'phone' | 'url' | 'destination' | 'json';

export interface FieldBase {
  /** Machine name. Becomes the key inside the entry's `data` object. */
  name: string;
  /** Hebrew label shown above the input. */
  label: string;
  /** Hebrew guidance: what belongs here, and what makes a good value. */
  help?: string;
  placeholder?: string;
  required?: boolean;
  /** Owner setup metadata, independent of validation requiredness. */
  setup?: 'required' | 'recommended';
  /** Neutral example values that must not count as configured. */
  setupMissingValues?: Array<string | number | boolean>;
  /** Column span in the admin form grid. */
  width?: 'full' | 'half' | 'third';
  /** Group related fields under a heading in the editor. */
  section?: string;
  /** Show this field only when another field holds one of these values. */
  showWhen?: { field: string; equals: (string | number | boolean)[] };
  /** Kept out of the admin UI but still validated (for machine-managed data). */
  hidden?: boolean;
}

export interface TextField extends FieldBase {
  kind: 'text' | 'textarea' | 'email' | 'phone' | 'url' | 'destination' | 'color' | 'icon';
  minLength?: number;
  maxLength?: number;
  /** Optional browser/server validation pattern for structured codes. */
  pattern?: string;
  patternMessage?: string;
  /** Soft target shown as a live counter, e.g. "55–60 characters reads best". */
  recommendedLength?: { min: number; max: number };
  default?: string;
  /** Force LTR input — for URLs, e-mail and codes inside an RTL form. */
  ltr?: boolean;
  rows?: number;
}

export interface SlugField extends FieldBase {
  kind: 'slug';
  /** Field whose value seeds the slug when it is empty. */
  from?: string;
  default?: string;
}

export interface RichTextField extends FieldBase {
  kind: 'richtext';
  /** Markdown is the storage format; it is sanitised when rendered. */
  default?: string;
  maxLength?: number;
  rows?: number;
}

export interface NumberField extends FieldBase {
  kind: 'number';
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  default?: number;
  /** Suffix shown inside the input, e.g. "₪" or "דק׳". */
  unit?: string;
}

export interface BooleanField extends FieldBase {
  kind: 'boolean';
  default?: boolean;
  /** Hebrew text shown next to the switch when on / off. */
  onLabel?: string;
  offLabel?: string;
}

export interface SelectOption {
  value: string;
  label: string;
  help?: string;
}

export interface SelectField extends FieldBase {
  kind: 'select' | 'multiselect';
  options: SelectOption[];
  default?: string | string[];
  /** Render as segmented buttons instead of a dropdown (≤4 options). */
  inline?: boolean;
}

export interface DateField extends FieldBase {
  kind: 'date';
  /** ISO date (YYYY-MM-DD) by default; set true for date + time. */
  withTime?: boolean;
  default?: string;
}

export interface MediaField extends FieldBase {
  kind: 'media' | 'gallery';
  /** Accepted MIME prefixes. Defaults to images only. */
  accept?: string[];
  /** Gallery only. */
  maxItems?: number;
  /** Hebrew note about the ideal crop/size, shown in the picker. */
  sizeHint?: string;
}

export interface LinkField extends FieldBase {
  kind: 'link';
  default?: { label?: string; href?: string };
}

export interface ListField extends FieldBase {
  kind: 'list';
  /** Fields repeated for each item. */
  of: Field[];
  /** Which sub-field to show as the row title in the collapsed list. */
  itemLabelField?: string;
  minItems?: number;
  maxItems?: number;
  /** Hebrew label for the "add" button, e.g. "הוספת שלב". */
  addLabel?: string;
}

export interface GroupField extends FieldBase {
  kind: 'group';
  of: Field[];
  /** Start collapsed in the editor. */
  collapsed?: boolean;
}

export interface RelationField extends FieldBase {
  kind: 'relation';
  /** Content type(s) that may be linked. */
  to: string;
  /** One target or many. */
  many?: boolean;
  maxItems?: number;
}

export interface JsonField extends FieldBase {
  kind: 'json';
  /** Advanced escape hatch. Always explain what belongs here. */
  default?: unknown;
}

export type Field =
  | TextField | SlugField | RichTextField | NumberField | BooleanField
  | SelectField | DateField | MediaField | LinkField | ListField
  | GroupField | RelationField | JsonField;

// ── Helpers ─────────────────────────────────────────────────────────────────

export function isContainerField(field: Field): field is ListField | GroupField {
  return field.kind === 'list' || field.kind === 'group';
}

/** Depth-first walk over a field tree, including list/group children. */
export function walkFields(fields: Field[], visit: (field: Field, path: string[]) => void, path: string[] = []): void {
  for (const field of fields) {
    const next = [...path, field.name];
    visit(field, next);
    if (isContainerField(field)) walkFields(field.of, visit, next);
  }
}

export function findField(fields: Field[], name: string): Field | undefined {
  for (const field of fields) {
    if (field.name === name) return field;
    if (isContainerField(field)) {
      const nested = findField(field.of, name);
      if (nested) return nested;
    }
  }
  return undefined;
}

/** Default value for one field, used when creating a new entry. */
export function defaultValueFor(field: Field): unknown {
  switch (field.kind) {
    case 'text': case 'textarea': case 'email': case 'phone': case 'url': case 'destination':
    case 'color': case 'icon': case 'slug': case 'richtext':
      return (field as { default?: string }).default ?? '';
    case 'number':
      return field.default ?? null;
    case 'boolean':
      return field.default ?? false;
    case 'select':
      return field.default ?? (field.required ? (field.options[0]?.value ?? '') : '');
    case 'multiselect':
      return Array.isArray(field.default) ? field.default : [];
    case 'date':
      return field.default ?? '';
    case 'media':
      return null;
    case 'gallery':
      return [];
    case 'link':
      return { label: field.default?.label ?? '', href: field.default?.href ?? '' };
    case 'list':
      return [];
    case 'group':
      return Object.fromEntries(field.of.map((f) => [f.name, defaultValueFor(f)]));
    case 'relation':
      return field.many ? [] : null;
    case 'json':
      return field.default ?? null;
    default:
      return null;
  }
}

export function defaultDataFor(fields: Field[]): Record<string, unknown> {
  return Object.fromEntries(fields.map((f) => [f.name, defaultValueFor(f)]));
}
