import { describe, expect, it } from 'vitest';
import { defaultDataFor, defaultValueFor, findField, walkFields, type Field } from '@core/content/fields';
import { objectSchema, sanitizeData, fieldErrors, entrySchema, parseBoolean, seoSchema } from '@core/content/schema';
import { requireContentType } from '@core/content/registry';
import { liveFieldError } from '@core/admin/validation';
import { contactDestinations } from '@core/admin/destinations';
import type { ContentTypeDefinition } from '@core/content/types';

/**
 * The field system is the contract every other layer depends on: if a
 * declaration does not turn into the right validator, the admin, the API and
 * the seed all silently disagree.
 */

const fields: Field[] = [
  { kind: 'text', name: 'title', label: 'כותרת', required: true, maxLength: 20 },
  { kind: 'email', name: 'email', label: 'מייל' },
  { kind: 'number', name: 'count', label: 'כמות', integer: true, min: 1, max: 5 },
  { kind: 'boolean', name: 'active', label: 'פעיל', default: true },
  { kind: 'select', name: 'kind', label: 'סוג', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
  { kind: 'slug', name: 'key', label: 'מפתח' },
  { kind: 'richtext', name: 'body', label: 'תוכן' },
  { kind: 'media', name: 'image', label: 'תמונה' },
  { kind: 'gallery', name: 'photos', label: 'גלריה', maxItems: 2 },
  { kind: 'link', name: 'cta', label: 'קישור' },
  {
    kind: 'list', name: 'steps', label: 'שלבים', itemLabelField: 'name',
    of: [{ kind: 'text', name: 'name', label: 'שם', required: true }],
  },
  { kind: 'group', name: 'meta', label: 'מטא', of: [{ kind: 'text', name: 'note', label: 'הערה' }] },
];

describe('default values', () => {
  it('produces an empty-but-complete object for a new entry', () => {
    const data = defaultDataFor(fields);
    expect(data).toMatchObject({
      title: '', email: '', count: null, active: true, kind: '', key: '', body: '',
      image: null, photos: [], cta: { label: '', href: '' }, steps: [], meta: { note: '' },
    });
  });

  it('honours an explicit default', () => {
    expect(defaultValueFor({ kind: 'text', name: 'x', label: 'x', default: 'hi' })).toBe('hi');
  });
});

describe('schema derivation', () => {
  const schema = objectSchema(fields);

  it('accepts a complete, valid object', () => {
    const result = schema.safeParse({
      ...defaultDataFor(fields), title: 'שלום', email: 'a@b.com', count: 3, kind: 'a', key: 'my-key',
    });
    expect(result.success).toBe(true);
  });

  it('rejects a missing required field with a Hebrew message', () => {
    const result = schema.safeParse({ ...defaultDataFor(fields), title: '' });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error).title).toContain('שדה חובה');
  });

  it('rejects a value outside a numeric range', () => {
    expect(schema.safeParse({ ...defaultDataFor(fields), title: 'x', count: 9 }).success).toBe(false);
  });

  it('rejects an unknown select option', () => {
    expect(schema.safeParse({ ...defaultDataFor(fields), title: 'x', kind: 'zzz' }).success).toBe(false);
  });

  it('validates structured text codes while still allowing an optional empty value', () => {
    const tracking = objectSchema([{
      kind: 'text', name: 'measurementId', label: 'מזהה מדידה',
      pattern: '^G-[A-Z0-9]{4,20}$', patternMessage: 'מזהה המדידה אינו במבנה הנכון.',
    }]);
    expect(tracking.safeParse({ measurementId: '' }).success).toBe(true);
    expect(tracking.safeParse({ measurementId: 'G-ABC123' }).success).toBe(true);
    const invalid = tracking.safeParse({ measurementId: '123' });
    expect(invalid.success).toBe(false);
    if (!invalid.success) expect(fieldErrors(invalid.error).measurementId).toBe('מזהה המדידה אינו במבנה הנכון.');
  });

  it('rejects a slug with spaces or Hebrew', () => {
    expect(schema.safeParse({ ...defaultDataFor(fields), title: 'x', key: 'לא תקין' }).success).toBe(false);
    expect(schema.safeParse({ ...defaultDataFor(fields), title: 'x', key: 'ok-slug' }).success).toBe(true);
  });

  it('rejects an unsafe link but accepts an internal one', () => {
    expect(schema.safeParse({ ...defaultDataFor(fields), title: 'x', cta: { label: 'a', href: 'javascript:alert(1)' } }).success).toBe(false);
    expect(schema.safeParse({ ...defaultDataFor(fields), title: 'x', cta: { label: 'a', href: '/contact' } }).success).toBe(true);
  });

  it('enforces the gallery item limit', () => {
    expect(schema.safeParse({ ...defaultDataFor(fields), title: 'x', photos: ['a', 'b', 'c'] }).success).toBe(false);
  });

  it('drops unknown keys instead of failing, so a removed field never blocks a save', () => {
    const result = schema.safeParse({ ...defaultDataFor(fields), title: 'x', legacyField: 'gone' });
    expect(result.success).toBe(true);
    if (result.success) expect('legacyField' in result.data).toBe(false);
  });

  it('validates fields nested inside a list', () => {
    const bad = schema.safeParse({ ...defaultDataFor(fields), title: 'x', steps: [{ name: '' }] });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(Object.keys(fieldErrors(bad.error))).toContain('steps.0.name');
  });
});

describe('sanitisation on write', () => {
  it('strips executable HTML from rich text, including inside a list', () => {
    const data = sanitizeData(fields, {
      body: '<p>שלום</p><script>alert(1)</script><img src=x onerror=alert(2)>',
      steps: [{ name: 'ok' }],
      meta: { note: 'plain' },
    });
    expect(String(data.body)).not.toContain('<script');
    expect(String(data.body)).not.toContain('onerror');
    expect(String(data.body)).toContain('שלום');
  });
});

describe('entry payload schema', () => {
  const definition: ContentTypeDefinition = {
    name: 'demo', kind: 'collection', label: { singular: 'דמו', plural: 'דמו' }, fields,
  };

  it('requires a valid slug for a collection', () => {
    expect(entrySchema(definition).safeParse({ slug: 'Bad Slug', title: 'x', data: defaultDataFor(fields) }).success).toBe(false);
  });

  it('allows a singleton to omit its slug', () => {
    const singleton: ContentTypeDefinition = { ...definition, kind: 'singleton' };
    const result = entrySchema(singleton).safeParse({ title: 'x', data: { ...defaultDataFor(fields), title: 'y' } });
    expect(result.success).toBe(true);
  });
});

describe('field tree helpers', () => {
  it('walks into lists and groups', () => {
    const seen: string[] = [];
    walkFields(fields, (field, path) => seen.push(path.join('.')));
    expect(seen).toContain('steps.name');
    expect(seen).toContain('meta.note');
  });

  it('finds a nested field by name', () => {
    expect(findField(fields, 'note')?.label).toBe('הערה');
  });
});

/**
 * HEBREW ALL THE WAY DOWN.
 *
 * Zod answers a missing or wrongly-typed value in English — "Invalid input:
 * expected string, received undefined" — and that message travels straight to
 * whoever submitted the form, because a type failure short-circuits every
 * `.min()` and `.regex()` message the field defines. A visitor filling in a
 * contact form in Hebrew must never see it, and neither must the owner.
 */
describe('validation messages are Hebrew', () => {
  const HEBREW = /[֐-׿]/;
  const ENGLISH_LEAK = /Invalid input|expected|received|Required|Too small|Too big|Invalid option/i;

  /** One of each field kind, in both required and optional form. */
  const samples: Field[] = [
    { kind: 'text', name: 'a', label: 'שם', required: true },
    { kind: 'textarea', name: 'b', label: 'תיאור', required: true },
    { kind: 'richtext', name: 'c', label: 'תוכן', required: true },
    { kind: 'email', name: 'd', label: 'דוא״ל', required: true },
    { kind: 'phone', name: 'e', label: 'טלפון', required: true },
    { kind: 'url', name: 'f', label: 'אתר', required: true },
    { kind: 'slug', name: 'g', label: 'כתובת', required: true },
    { kind: 'color', name: 'h', label: 'צבע', required: true },
    { kind: 'icon', name: 'i', label: 'אייקון', required: true },
    { kind: 'number', name: 'j', label: 'מחיר', required: true },
    { kind: 'date', name: 'k', label: 'תאריך', required: true },
    { kind: 'select', name: 'l', label: 'סוג', required: true, options: [{ value: 'x', label: 'איקס' }] },
    { kind: 'multiselect', name: 'm', label: 'תגיות', options: [{ value: 'x', label: 'איקס' }] },
    { kind: 'media', name: 'n', label: 'תמונה' },
    { kind: 'link', name: 'o', label: 'קישור', required: true },
  ];

  it('says something Hebrew when a required value never arrives', () => {
    for (const field of samples) {
      const result = objectSchema([field]).safeParse({});
      if (result.success) continue; // optional fields legitimately pass
      const message = fieldErrors(result.error)[field.name] ?? '';
      expect(message, `${field.kind} produced: ${message}`).toMatch(HEBREW);
      expect(message, `${field.kind} leaked English: ${message}`).not.toMatch(ENGLISH_LEAK);
    }
  });

  it('says something Hebrew when a value arrives as the wrong type', () => {
    for (const field of samples) {
      const result = objectSchema([field]).safeParse({ [field.name]: { unexpected: true } });
      if (result.success) continue;
      const message = Object.values(fieldErrors(result.error))[0] ?? '';
      expect(message, `${field.kind} produced: ${message}`).toMatch(HEBREW);
      expect(message, `${field.kind} leaked English: ${message}`).not.toMatch(ENGLISH_LEAK);
    }
  });

  it('keeps the specific message when a value is present but wrong', () => {
    const errors = fieldErrors(
      objectSchema([{ kind: 'email', name: 'mail', label: 'דוא״ל', required: true }]).safeParse({ mail: 'nope' })
        .error!,
    );
    expect(errors.mail).toContain('כתובת מייל לא תקינה');
  });

  it('names the missing field on the entry envelope too', () => {
    const definition = requireContentType('post');
    const result = entrySchema(definition).safeParse({});
    expect(result.success).toBe(false);
    for (const message of Object.values(fieldErrors(result.error!))) {
      expect(message).toMatch(HEBREW);
      expect(message).not.toMatch(ENGLISH_LEAK);
    }
  });
});

describe('live validation in the form', () => {
  const HEBREW_TEXT = /[֐-׿]/;

  it('accepts every value the write schema accepts', () => {
    const cases: Array<[Field, string]> = [
      [{ kind: 'email', name: 'mail', label: 'מייל' }, 'owner@example.com'],
      [{ kind: 'phone', name: 'phone', label: 'טלפון' }, '03-123 4567'],
      [{ kind: 'phone', name: 'phone', label: 'טלפון' }, '+972501234567'],
      [{ kind: 'url', name: 'site', label: 'אתר' }, 'https://example.com/page?a=1'],
      [{ kind: 'destination', name: 'href', label: 'יעד' }, '/blog/kitchen'],
      [{ kind: 'destination', name: 'href', label: 'יעד' }, '#contact'],
      [{ kind: 'destination', name: 'href', label: 'יעד' }, 'tel:+97231234567'],
      [{ kind: 'destination', name: 'href', label: 'יעד' }, 'https://wa.me/972501234567'],
      [{ kind: 'slug', name: 'slug', label: 'כתובת' }, 'kitchen-renovation-2026'],
      [{ kind: 'color', name: 'color', label: 'צבע' }, '#325b92'],
    ];
    for (const [field, value] of cases) {
      expect(liveFieldError(field, value), `${field.kind} rejected ${value}`).toBe('');
      const parsed = objectSchema([field]).safeParse({ [field.name]: value });
      expect(parsed.success, `schema rejected ${value}`).toBe(true);
    }
  });

  it('explains in Hebrew what a correct value looks like', () => {
    const cases: Array<[Field, string]> = [
      [{ kind: 'email', name: 'mail', label: 'מייל' }, 'not-an-email'],
      [{ kind: 'phone', name: 'phone', label: 'טלפון' }, 'טלפון שלי'],
      [{ kind: 'url', name: 'site', label: 'אתר' }, 'example.com'],
      [{ kind: 'destination', name: 'href', label: 'יעד' }, 'blog/kitchen'],
      [{ kind: 'slug', name: 'slug', label: 'כתובת' }, 'מטבח חדש'],
      [{ kind: 'color', name: 'color', label: 'צבע' }, 'כחול'],
    ];
    for (const [field, value] of cases) {
      const message = liveFieldError(field, value);
      expect(message, `${field.kind} stayed silent on ${value}`).not.toBe('');
      expect(message).toMatch(HEBREW_TEXT);
    }
  });

  it('says nothing about an empty field — that is what help text is for', () => {
    expect(liveFieldError({ kind: 'url', name: 'site', label: 'אתר' }, '')).toBe('');
  });

  it('prefers a field own pattern message', () => {
    const field: Field = {
      kind: 'text', name: 'ga', label: 'מזהה מדידה',
      pattern: '^G-[A-Z0-9]{4,20}$', patternMessage: 'המזהה צריך להתחיל ב-G-.',
    };
    expect(liveFieldError(field, 'nope')).toBe('המזהה צריך להתחיל ב-G-.');
    expect(liveFieldError(field, 'G-ABCD1234')).toBe('');
  });
});

describe('contact actions offered as destinations', () => {
  it('builds dial, WhatsApp and mail targets from Site Settings', () => {
    const options = contactDestinations({
      phone: '03-123 4567', phoneDisplay: '03-1234567', whatsapp: '+972 50 123 4567', email: 'info@example.com',
    });
    expect(options.map((option) => option.value)).toEqual([
      'tel:031234567', 'https://wa.me/972501234567', 'mailto:info@example.com',
    ]);
    for (const option of options) {
      expect(option.label).toMatch(/[֐-׿]/);
      expect(liveFieldError({ kind: 'destination', name: 'href', label: 'יעד' }, option.value)).toBe('');
    }
  });

  it('offers nothing it cannot complete', () => {
    expect(contactDestinations({ phone: '', whatsapp: '', email: '' })).toEqual([]);
    expect(contactDestinations(undefined)).toEqual([]);
  });
});

/**
 * An error that points at the wrong problem costs more than no error: the
 * editor goes looking where nothing is wrong. Zod falls back to the
 * schema-level message for any limit that has none, so a 500-character title
 * reported as "title required" is what happens when one is left off.
 */
describe('validation messages name the real problem', () => {
  const definition = requireContentType('page');

  it('says a title is too long, not that it is missing', () => {
    const parsed = entrySchema(definition).safeParse({
      slug: 'ok', title: 'א'.repeat(500), data: { body: 'טקסט' },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const message = fieldErrors(parsed.error).title ?? '';
    expect(message).toContain('ארוכה מדי');
  });

  it('still says a title is missing when it is', () => {
    const parsed = entrySchema(definition).safeParse({ slug: 'ok', title: '', data: { body: 'טקסט' } });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(fieldErrors(parsed.error).title).toContain('נדרשת');
  });

  it('distinguishes a slug that is too long from one with bad characters', () => {
    const tooLong = entrySchema(definition).safeParse({
      slug: 'a'.repeat(200), title: 'כותרת', data: { body: 'טקסט' },
    });
    expect(tooLong.success).toBe(false);
    if (!tooLong.success) expect(fieldErrors(tooLong.error).slug).toContain('ארוכה מדי');

    const badShape = entrySchema(definition).safeParse({
      slug: 'Bad Slug!', title: 'כותרת', data: { body: 'טקסט' },
    });
    expect(badShape.success).toBe(false);
    if (!badShape.success) expect(fieldErrors(badShape.error).slug).toContain('אותיות אנגליות');
  });
});

describe('booleans mean what they say', () => {
  /**
   * `Boolean("false")` is true. A switch that a query string, a CLI flag or a
   * hand-written API call sets to "false" must read as off, and a value that is
   * not a boolean at all must be an error rather than a guess.
   */
  const schema = objectSchema([{ kind: 'boolean', name: 'active', label: 'פעיל', default: true }]);

  it.each([
    [false, false], ['false', false], ['0', false], [0, false], ['off', false], ['no', false],
    [true, true], ['true', true], ['1', true], [1, true], ['on', true], ['yes', true],
  ])('reads %j as %s', (input, expected) => {
    expect(schema.parse({ active: input }).active).toBe(expected);
  });

  it('falls back to the declared default when the value is missing', () => {
    expect(schema.parse({}).active).toBe(true);
    expect(schema.parse({ active: null }).active).toBe(true);
    expect(schema.parse({ active: '' }).active).toBe(true);
  });

  it('refuses a value that is not a boolean', () => {
    const result = schema.safeParse({ active: 'maybe' });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error).active).toContain('פעיל');
    expect(schema.safeParse({ active: { on: true } }).success).toBe(false);
  });

  it('applies the same reading to noindex and featured', () => {
    expect(seoSchema.parse({ noindex: 'false' }).noindex).toBe(false);
    expect(seoSchema.parse({ noindex: 'true' }).noindex).toBe(true);
    expect(seoSchema.safeParse({ noindex: 'hidden' }).success).toBe(false);
    const entry = entrySchema(requireContentType('page'));
    const base = { slug: 'x', title: 'x', data: { body: 'x' } };
    expect(entry.parse({ ...base, featured: 'false' }).featured).toBe(false);
    expect(entry.safeParse({ ...base, featured: 'sometimes' }).success).toBe(false);
  });

  it('exposes the parser for callers that compare before saving', () => {
    expect(parseBoolean('FALSE')).toBe(false);
    expect(parseBoolean(undefined)).toBeUndefined();
    expect(parseBoolean('nope')).toBeUndefined();
  });
});
