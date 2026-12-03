/**
 * EDGE-CASE CONTENT, DERIVED FROM THE CONTENT TYPES THEMSELVES.
 *
 * A template that looks right with the example post can still break with the
 * post the owner writes next year: a long title, a table, a list inside a
 * list, English inside Hebrew, a URL that does not wrap — or the opposite, a
 * post with every optional field left empty. For every collection type with
 * its own pages, two entries are generated from the field definitions:
 *
 *   rich     every field filled, lists at three items, rich text using every
 *            construct the Markdown renderer allows, long values;
 *   minimal  required fields only, at their shortest.
 *
 * Nothing here knows this site's types: a type a site adds gets its two
 * entries without a line of code. Every value is plainly test content —
 * never a fact, a testimonial or a number about a real business — and it is
 * written only into test databases (`npm run qa:fixtures` refuses production
 * and requires QA_FIXTURES=on).
 *
 * Plain functions of the definitions: the unit suite checks that every type's
 * fixtures pass its own schema.
 */
import { deflateSync } from 'node:zlib';
import type { Field } from '../../src/core/content/fields';
import type { ContentTypeDefinition } from '../../src/core/content/types';

export type Variant = 'rich' | 'minimal';

export const FIXTURE_SLUGS: Record<Variant, string> = { rich: 'qa-a11y-rich', minimal: 'qa-a11y-minimal' };

export const FIXTURE_TITLES: Record<Variant, string> = {
  rich: 'תוכן בדיקה לנגישות: כותרת ארוכה במיוחד שנשברת לכמה שורות במסך של טלפון, עם English words ומספר 2026',
  minimal: 'תוכן בדיקה מינימלי',
};

export interface FixtureContext {
  /** An uploaded test image, for media and gallery fields. */
  mediaId: string | null;
  /** Live entries of a type a relation may point at. */
  targets: (type: string) => string[];
}

const LONG_URL = 'https://www.example.com/a-very-long-address/that-does-not/break-on-its-own/a11y-reflow-check';

/** Every construct the site's Markdown allows, in Hebrew with Latin and numbers mixed in. */
export const RICH_MARKDOWN = `פסקת פתיחה של תוכן בדיקה. היא כוללת **הדגשה**, *נטוי*, \`קוד בתוך שורה\`, מילים באנגלית (Accessibility Check) ומספר טלפון 050-0000000.

## כותרת משנה ראשונה

פסקה עם [קישור פנימי לעמוד יצירת הקשר](/contact), [קישור חיצוני](https://example.com) וכתובת ארוכה שלא נשברת מעצמה: ${LONG_URL}

### כותרת ברמה שלישית

- פריט ראשון ברשימה
- פריט שני, ארוך יותר, כדי לבדוק שבירת שורות ברשימה בתוך עמודה צרה במסך של טלפון
  - פריט מקונן
  - פריט מקונן שני
- פריט שלישי

1. שלב ראשון
2. שלב שני
3. שלב שלישי

> ציטוט לדוגמה בתוך תוכן הבדיקה. זה אינו ציטוט של אדם אמיתי.

| עמודה ראשונה | עמודה שנייה | Column three |
| --- | --- | --- |
| תא | תא עם טקסט ארוך יותר | 1,234 |
| תא | תא | 5,678 |

#### כותרת ברמה רביעית

\`\`\`
קטע קוד
code block line two
\`\`\`

---

פסקת סיום.`;

const MINIMAL_MARKDOWN = 'פסקה אחת של תוכן בדיקה.';

const LONG_LINE = 'טקסט בדיקה ארוך במיוחד, שנכתב כדי לבדוק איך התבנית מתמודדת עם ערך שמשתמש עשוי להקליד: כמה משפטים, English text, מספרים כמו 1,234 וסימני פיסוק.';

function fit(value: string, field: { maxLength?: number; minLength?: number }, fallbackMax: number): string {
  const max = field.maxLength ?? fallbackMax;
  let out = value.slice(0, max).trim();
  while (field.minLength && out.length < field.minLength) out += ' בדיקה';
  return out.slice(0, max);
}

function clamp(value: number, min?: number, max?: number): number {
  return Math.min(max ?? value, Math.max(min ?? value, value));
}

function fieldValue(field: Field, variant: Variant, context: FixtureContext): unknown {
  const rich = variant === 'rich';
  switch (field.kind) {
    case 'text':
    case 'textarea': {
      if (field.pattern) return field.default ?? '';
      if (!rich) return field.required ? fit('בדיקה', field, 400) : '';
      const text = field.kind === 'textarea' ? `${LONG_LINE}\n\n${LONG_LINE}` : LONG_LINE;
      return fit(text, field, field.kind === 'textarea' ? 4000 : 400);
    }
    case 'email': return rich || field.required ? 'qa-fixture@example.com' : '';
    case 'phone': return rich || field.required ? '050-0000000' : '';
    case 'url': return rich || field.required ? 'https://example.com/a11y-check' : '';
    case 'destination': return rich || field.required ? '/contact' : '';
    case 'color': return rich || field.required ? (field.default || '#1d4ed8') : '';
    case 'icon': return field.default ?? '';
    case 'slug': return rich || field.required ? 'qa-fixture' : '';
    case 'richtext': {
      if (!rich) return field.required ? MINIMAL_MARKDOWN : '';
      return field.maxLength && field.maxLength < RICH_MARKDOWN.length ? `${LONG_LINE}\n\n${LONG_LINE}`.slice(0, field.maxLength) : RICH_MARKDOWN;
    }
    case 'number': {
      if (!rich) return field.required ? clamp(field.min ?? 1, field.min, field.max) : null;
      const value = clamp(field.max ?? 1234, field.min, field.max);
      return field.integer ? Math.floor(value) : value;
    }
    case 'boolean': return rich;
    case 'select': {
      const value = typeof field.default === 'string' && field.default ? field.default : field.options[0]?.value ?? '';
      return rich || field.required ? value : '';
    }
    case 'multiselect': return rich ? field.options.map((option) => option.value) : [];
    case 'date': {
      if (!rich && !field.required) return '';
      return field.withTime ? '2026-01-15T09:30' : '2026-01-15';
    }
    case 'media': return rich ? context.mediaId : null;
    case 'gallery': return rich && context.mediaId ? Array.from({ length: Math.min(field.maxItems ?? 3, 3) }, () => context.mediaId) : [];
    case 'link': {
      if (!rich && !field.required) return { label: '', href: '' };
      return { label: rich ? 'קישור בדיקה עם טקסט שמסביר לאן הוא מוביל' : 'קישור', href: '/contact' };
    }
    case 'list': {
      const count = rich ? clamp(3, field.minItems, field.maxItems) : field.minItems ?? 0;
      return Array.from({ length: count }, () => fixtureData(field.of, variant, context));
    }
    case 'group': return fixtureData(field.of, variant, context);
    case 'relation': {
      const targets = context.targets(field.to);
      if (field.many) return rich ? targets.slice(0, Math.min(field.maxItems ?? 3, 3)) : field.required ? targets.slice(0, 1) : [];
      return rich || field.required ? targets[0] ?? null : null;
    }
    case 'json': return field.default ?? null;
    default: return null;
  }
}

/** Field values for one variant. Hidden fields are machine-managed and keep their defaults. */
export function fixtureData(fields: readonly Field[], variant: Variant, context: FixtureContext): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.hidden) continue;
    out[field.name] = fieldValue(field, variant, context);
  }
  return out;
}

/** The types that get fixtures: collections with pages of their own. */
export function fixtureTypes(definitions: readonly ContentTypeDefinition[]): ContentTypeDefinition[] {
  return definitions.filter((definition) => definition.kind === 'collection' && Boolean(definition.route));
}

/** The full entry to write: title, address, fields — and kept out of search engines. */
export function fixtureEntry(definition: ContentTypeDefinition, variant: Variant, context: FixtureContext) {
  return {
    slug: FIXTURE_SLUGS[variant],
    title: FIXTURE_TITLES[variant],
    data: fixtureData(definition.fields, variant, context),
    seo: { noindex: true },
    featured: variant === 'rich' && Boolean(definition.admin?.featurable),
  };
}

/** A small PNG in the brand-neutral grey of a placeholder, made without an image library. */
export function placeholderPng(width = 1200, height = 675): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) {
    const shade = 120 + Math.round((x / width) * 80);
    row[1 + x * 3] = shade; row[2 + x * 3] = shade + 10; row[3 + x * 3] = shade + 20;
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2; header[10] = 0; header[11] = 0; header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
