import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setRequestContext } from './helpers/route-harness';
import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { securityEvents, submissions } from '@core/db/schema/admin';
import { resetEnvCache } from '@core/env';
import type { Field } from '@core/content/fields';
import { allForms, getForm, requireForm, validateForms } from '@core/forms/registry';
import { referenceForm, REFERENCE_FORM_KEY } from '@core/forms/reference';
import { formErrors, formSchema } from '@core/forms/schema';
import {
  FORM_POST_FIELDS, PUBLIC_FIELD_KINDS, initialFormValues, isCalendarValue, maxLengthFor, normalizeNumberInput, publicFieldProblems,
} from '@core/forms/fields';
import { readFormPost } from '@core/forms/post';
import { formatFieldValue, presentSubmission } from '@core/forms/present';
import { formResultCookieName, openFormResult, readFormResult, sealFormResult } from '@core/forms/result';
import { issueFormToken, submitForm } from '@core/forms/service';
import { CONSENT_ERROR_KEY, type FormDefinition, type FormResult } from '@core/forms/types';
// The forms this site ships, not the reference site the engine is tested
// against (`@site/forms`; vitest.config.ts).
import { forms as siteForms } from '../src/site/forms';

import * as formRoute from '../src/app/api/forms/[key]/route';

/**
 * THE PUBLIC FORM, END TO END BELOW THE BROWSER.
 *
 * The browser suite (`tests/e2e/forms.spec.ts`) sends the forms for real, with
 * JavaScript and without. This suite pins down every rule underneath it: which
 * field kinds a public form may ask for, how each is converted and checked on
 * the server, how a form the browser posted itself is read, how its outcome is
 * carried back without a byte of it in the address, and how a stored value is
 * shown to the owner — including every way a hostile request can arrive.
 */

const BASE = 'https://test.example.com';
let ipCounter = 0;
/** A fresh network per request (addresses are counted by /24), so the per-IP limit trips only where a test means it to. */
const nextIp = () => { const n = ipCounter++; return `203.${Math.floor(n / 250) % 250}.${n % 250}.7`; };

/** A render token issued `ageMs` ago — old enough to pass the minimum fill time. */
function agedToken(key: string, ageMs = 10_000): string {
  return issueFormToken(key, Date.now() - ageMs);
}

beforeAll(async () => {
  process.env.QA_FIXTURES = 'on';
  resetEnvCache();
  await ensureSchemas();
});

afterAll(() => {
  delete process.env.QA_FIXTURES;
  resetEnvCache();
});

const form = (fields: Field[], extra: Partial<FormDefinition> = {}): FormDefinition => ({
  key: 'probe',
  label: 'טופס בדיקה',
  submitLabel: 'שליחה',
  success: { title: 'נשלח', body: 'תודה' },
  fields: [{ kind: 'text', name: 'name', label: 'שם', required: true }, ...fields],
  ...extra,
});

// ── The contract ────────────────────────────────────────────────────────────

describe('the public field contract', () => {
  it('ships forms that keep it, the reference form included', () => {
    expect(validateForms(siteForms)).toEqual([]);
    expect(validateForms([referenceForm])).toEqual([]);
    const kinds = new Set(referenceForm.fields.map((field) => field.kind));
    for (const kind of PUBLIC_FIELD_KINDS) expect(kinds, `reference form lacks ${kind}`).toContain(kind);
  });

  it('registers the reference form only while QA fixtures are on', () => {
    expect(getForm(REFERENCE_FORM_KEY)?.key).toBe(REFERENCE_FORM_KEY);
    process.env.QA_FIXTURES = 'off';
    resetEnvCache();
    try {
      expect(getForm(REFERENCE_FORM_KEY)).toBeUndefined();
      expect(allForms().map((f) => f.key)).not.toContain(REFERENCE_FORM_KEY);
    } finally {
      process.env.QA_FIXTURES = 'on';
      resetEnvCache();
    }
  });

  it('never registers it in production, whatever the variable says', () => {
    const previous = process.env.APP_ENV;
    process.env.APP_ENV = 'production';
    resetEnvCache();
    try {
      // A production environment refuses to build without its secrets; the
      // registry must still say no before that matters.
      let registered: string[] = [];
      try { registered = allForms().map((f) => f.key); } catch { registered = []; }
      expect(registered).not.toContain(REFERENCE_FORM_KEY);
    } finally {
      process.env.APP_ENV = previous;
      resetEnvCache();
    }
  });

  it('refuses every kind a visitor cannot be asked for, with the reason and the kind to use', () => {
    const unsupported: Field[] = [
      { kind: 'richtext', name: 'body', label: 'טקסט עשיר' },
      { kind: 'media', name: 'photo', label: 'תמונה' },
      { kind: 'gallery', name: 'photos', label: 'תמונות' },
      { kind: 'link', name: 'cta', label: 'קישור' },
      { kind: 'list', name: 'rows', label: 'רשימה', of: [{ kind: 'text', name: 'x', label: 'x' }] },
      { kind: 'group', name: 'box', label: 'קבוצה', of: [{ kind: 'text', name: 'y', label: 'y' }] },
      { kind: 'relation', name: 'service', label: 'שירות', to: 'service' },
      { kind: 'json', name: 'raw', label: 'JSON' },
      { kind: 'slug', name: 'slug', label: 'כתובת' },
      { kind: 'color', name: 'tone', label: 'צבע' },
      { kind: 'icon', name: 'glyph', label: 'אייקון' },
      { kind: 'destination', name: 'go', label: 'יעד' },
    ];
    const problems = publicFieldProblems(form(unsupported));
    for (const field of unsupported) {
      const line = problems.find((problem) => problem.includes(`"${field.name}"`));
      expect(line, field.kind).toContain(`סוג השדה ${field.kind} אינו נתמך בטופס ציבורי`);
    }
    expect(problems.find((p) => p.includes('"body"'))).toContain('textarea');
    expect(problems.find((p) => p.includes('"cta"'))).toContain('url');
  });

  it('refuses a name the form already uses for its own fields', () => {
    const withConsent = form(
      [
        { kind: 'url', name: 'website', label: 'אתר' },
        { kind: 'boolean', name: 'consent', label: 'הסכמה' },
        { kind: 'boolean', name: 'marketing', label: 'דיוור' },
        { kind: 'text', name: '_token', label: 'טוקן' },
        { kind: 'text', name: '$ACTION_ID', label: 'פעולה' },
        { kind: 'text', name: 'form-name', label: 'נטליפיי' },
      ],
      { consent: { requiredLabel: 'מאשר', marketingLabel: 'דיוור' } },
    );
    const problems = publicFieldProblems(withConsent);
    for (const name of ['website', 'consent', 'marketing', '_token', '$ACTION_ID', 'form-name']) {
      expect(problems.some((p) => p.includes(`"${name}"`)), name).toBe(true);
    }
    // The same names are free when the form does not use them for itself.
    const free = form(
      [{ kind: 'url', name: 'website', label: 'אתר' }, { kind: 'boolean', name: 'consent', label: 'הסכמה' }],
      { antiSpam: { honeypot: false } },
    );
    expect(publicFieldProblems(free)).toEqual([]);
  });

  it('refuses duplicates, bad names, unusable choices and impossible defaults', () => {
    const problems = publicFieldProblems(form([
      { kind: 'text', name: 'name', label: 'שוב שם' },
      { kind: 'text', name: 'two words', label: 'רווח' },
      { kind: 'text', name: 'nolabel', label: ' ' },
      { kind: 'select', name: 'empty', label: 'ריק', options: [] },
      { kind: 'select', name: 'twice', label: 'כפול', options: [{ value: 'a', label: 'א' }, { value: 'a', label: 'ב' }] },
      { kind: 'select', name: 'blank', label: 'ערך ריק', options: [{ value: '', label: 'ריק' }] },
      { kind: 'select', name: 'baddefault', label: 'ברירת מחדל', options: [{ value: 'a', label: 'א' }], default: 'z' },
      { kind: 'multiselect', name: 'manydefault', label: 'מרובה', options: [{ value: 'a', label: 'א' }], default: ['a', 'z'] },
      { kind: 'number', name: 'range', label: 'טווח', min: 10, max: 1 },
      { kind: 'number', name: 'step', label: 'צעד', step: 0 },
      { kind: 'number', name: 'outside', label: 'מחוץ', min: 0, max: 5, default: 9 },
      { kind: 'date', name: 'when', label: 'מתי', default: '2026-02-31' },
      { kind: 'text', name: 'code', label: 'קוד', pattern: '([' },
      { kind: 'text', name: 'cond', label: 'מותנה', showWhen: { field: 'name', equals: ['x'] } },
      { kind: 'text', name: 'secret', label: 'מוסתר', hidden: true },
    ]));
    const about = (name: string) => problems.filter((p) => p.includes(`"${name}"`)).join(' | ');
    expect(about('name')).toContain('פעמיים');
    expect(about('two words')).toContain('בלי רווחים');
    expect(about('nolabel')).toContain('אין תווית');
    expect(about('empty')).toContain('אין לשדה אפשרויות');
    expect(about('twice')).toContain('אותו ערך');
    expect(about('blank')).toContain('שאינו ריק');
    expect(about('baddefault')).toContain('ברירת המחדל אינו');
    expect(about('manydefault')).toContain('ברירת המחדל אינו');
    expect(about('range')).toContain('המינימום גדול');
    expect(about('step')).toContain('חיובי');
    expect(about('outside')).toContain('מחוץ לטווח');
    expect(about('when')).toContain('2026-01-31');
    expect(about('code')).toContain('pattern');
    expect(about('cond')).toContain('showWhen');
    expect(about('secret')).toContain('hidden');
  });

  it('is what site:check runs', () => {
    const problems = validateForms([form([{ kind: 'richtext', name: 'body', label: 'גוף' }])]);
    expect(problems.some((p) => p.includes('richtext'))).toBe(true);
  });

  it('opens a form on its defaults, and on what the visitor typed when it comes back', () => {
    const start = initialFormValues(referenceForm);
    expect(start.newsletter).toBe(true);
    expect(start.existingCustomer).toBe(false);
    expect(start.extras).toEqual(['warranty']);
    expect(start.services).toEqual([]);
    expect(start.budget).toBe('5000');
    expect(start.contactTime).toBe('any');
    expect(start.fullName).toBe('');

    const back = initialFormValues(referenceForm, { fullName: 'דנה', newsletter: false, services: ['build'], rooms: ['x'] as never });
    expect(back.fullName).toBe('דנה');
    expect(back.newsletter).toBe(false);
    expect(back.services).toEqual(['build']);
    // A value of the wrong shape is not carried back into the box.
    expect(back.rooms).toBe('');
  });

  it('knows a real date from one that only looks like one', () => {
    expect(isCalendarValue('2028-02-29', false)).toBe(true);
    expect(isCalendarValue('2027-02-29', false)).toBe(false);
    expect(isCalendarValue('2026-13-01', false)).toBe(false);
    expect(isCalendarValue('2026-10-17T23:59', true)).toBe(true);
    expect(isCalendarValue('2026-10-17T24:00', true)).toBe(false);
    expect(isCalendarValue('2026-10-17', true)).toBe(false);
    expect(isCalendarValue('2026-10-17T09:30<script>', true)).toBe(false);
  });
});

// ── Server-side validation, kind by kind ────────────────────────────────────

describe('validating a submission by field kind', () => {
  const schema = formSchema(referenceForm);
  const good = {
    fullName: 'דנה כהן', phone: '050-1234567', rooms: '3', startDate: '2026-11-02', area: 'center',
    services: ['build', 'design'], termsAccepted: 'yes',
  };
  const parse = (values: Record<string, unknown>) => schema.safeParse({ ...good, ...values });
  const errorOf = (values: Record<string, unknown>, name: string) => {
    const result = parse(values);
    return result.success ? undefined : formErrors(result.error)[name];
  };

  it('converts every value to the type it is stored as', () => {
    const result = parse({ budget: '7,500', visitAt: '2026-11-03T10:30', companySite: 'www.example.co.il', extras: 'insurance' });
    expect(result.success).toBe(true);
    const data = result.data!;
    expect(data.rooms).toBe(3);
    expect(data.budget).toBe(7500);
    expect(data.termsAccepted).toBe(true);
    expect(data.existingCustomer).toBe(false);
    // Absent is "not ticked", whatever the declared default.
    expect(data.newsletter).toBe(false);
    // Declared order, not the order they were ticked in.
    expect(data.services).toEqual(['design', 'build']);
    expect(data.extras).toEqual(['insurance']);
    expect(data.companySite).toBe('https://www.example.co.il');
    expect(data.visitAt).toBe('2026-11-03T10:30');
    expect(data.contactTime).toBe('');
  });

  it('holds a required checkbox to being ticked, and a yes/no to yes or no', () => {
    expect(errorOf({ termsAccepted: false }, 'termsAccepted')).toBe('קראתי ואני מסכים/ה לתנאי השירות – יש לסמן כדי להמשיך');
    expect(errorOf({ termsAccepted: undefined }, 'termsAccepted')).toContain('יש לסמן');
    expect(errorOf({ existingCustomer: 'maybe' }, 'existingCustomer')).toContain('ערך לא תקין');
    expect(parse({ existingCustomer: 'on' }).data?.existingCustomer).toBe(true);
    expect(parse({ existingCustomer: 'false' }).data?.existingCustomer).toBe(false);
  });

  it('holds numbers to their range, whole numbers and step', () => {
    expect(errorOf({ rooms: '' }, 'rooms')).toBe('מספר חדרים – שדה חובה');
    expect(errorOf({ rooms: 'שלושה' }, 'rooms')).toBeTruthy();
    expect(errorOf({ rooms: '0' }, 'rooms')).toContain('לא פחות מ-1');
    expect(errorOf({ rooms: '13' }, 'rooms')).toContain('לא יותר מ-12');
    expect(errorOf({ rooms: '2.5' }, 'rooms')).toContain('מספר שלם');
    expect(errorOf({ rooms: 'Infinity' }, 'rooms')).toBeTruthy();
    expect(errorOf({ budget: '5250' }, 'budget')).toContain('בקפיצות של 500');
    expect(parse({ budget: '' }).success).toBe(true);
    expect(normalizeNumberInput(' 1,250.5 ')).toBe('1250.5');
    // A comma that is not a thousands separator is not guessed at.
    expect(normalizeNumberInput('1,5')).toBe('1,5');
    expect(errorOf({ budget: '1,5' }, 'budget')).toBeTruthy();
  });

  it('accepts only real dates and times', () => {
    expect(errorOf({ startDate: '' }, 'startDate')).toBe('תאריך התחלה רצוי – שדה חובה');
    expect(errorOf({ startDate: '2026-02-31' }, 'startDate')).toBe('תאריך התחלה רצוי – תאריך לא תקין');
    expect(errorOf({ startDate: '31/10/2026' }, 'startDate')).toContain('תאריך לא תקין');
    expect(errorOf({ visitAt: '2026-10-17T25:00' }, 'visitAt')).toContain('לא תקינים');
    expect(errorOf({ visitAt: '2026-10-17T10:00Z' }, 'visitAt')).toContain('לא תקינים');
    expect(parse({ visitAt: '' }).success).toBe(true);
  });

  it('accepts web addresses only, completing a bare host', () => {
    for (const bad of ['javascript:alert(1)', 'ftp://example.com', 'mailto:a@example.com', 'https://user:pw@example.com', '/relative', 'not a url']) {
      expect(errorOf({ companySite: bad }, 'companySite'), bad).toContain('כתובת אתר לא תקינה');
    }
    expect(parse({ companySite: 'example.com/about' }).data?.companySite).toBe('https://example.com/about');
    expect(parse({ companySite: 'HTTP://Example.com' }).data?.companySite).toBe('HTTP://Example.com');
  });

  it('holds several choices to the options, and a required group to one at least', () => {
    expect(errorOf({ services: [] }, 'services')).toBe('השירותים שמעניינים אותך – יש לבחור לפחות אפשרות אחת');
    expect(errorOf({ services: undefined }, 'services')).toContain('לפחות אפשרות אחת');
    // One bad option is reported on the field, where the form shows it.
    expect(errorOf({ services: ['design', 'hacking'] }, 'services')).toContain('ערך לא מוכר');
    expect(parse({ services: ['design', 'design', 'design'] }).data?.services).toEqual(['design']);
    expect(errorOf({ services: [{ value: 'design' }] }, 'services')).toBeTruthy();
    expect(errorOf({ area: 'mars' }, 'area')).toContain('ערך לא מוכר');
    expect(errorOf({ contactTime: 'midnight' }, 'contactTime')).toContain('ערך לא מוכר');
  });

  it('drops what the form does not ask for, and never stores an unsupported kind as text', () => {
    const odd = formSchema(form([{ kind: 'group', name: 'box', label: 'קבוצה', of: [] }]));
    const result = odd.safeParse({ name: 'א', box: 'טקסט חופשי', extra: 'x', __proto__: { polluted: true } });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ name: 'א' });
  });

  it('keeps the contact form exactly as it was', () => {
    const contact = formSchema(requireForm('contact'));
    const result = contact.safeParse({ name: ' ישראל ', phone: '050-1234567', email: 'A@Example.com', topic: 'quote', message: 'שלום' });
    expect(result.data).toEqual({ name: 'ישראל', phone: '050-1234567', email: 'a@example.com', topic: 'quote', message: 'שלום' });
    const bad = contact.safeParse({ name: '', phone: 'לא מספר', email: 'nope', topic: 'other-thing' });
    const errors = formErrors(bad.error!);
    expect(errors.name).toBe('שם – שדה חובה');
    expect(errors.phone).toBe('טלפון – מספר טלפון לא תקין');
    expect(errors.email).toBe('מייל – כתובת מייל לא תקינה');
    expect(errors.topic).toBe('הנושא – ערך לא מוכר');
  });

  it('stops the browser at the same length the server does', () => {
    for (const field of requireForm('contact').fields) {
      const limit = maxLengthFor(field);
      if (!limit) continue;
      const sample = field.kind === 'email' ? `${'a'.repeat(limit - 12)}@example.com` : field.kind === 'phone' ? '0'.repeat(limit) : 'א'.repeat(limit);
      const at = formSchema(form([{ ...field, required: false } as Field])).safeParse({ name: 'א', [field.name]: sample });
      const over = formSchema(form([{ ...field, required: false } as Field])).safeParse({ name: 'א', [field.name]: `${sample}0` });
      expect(at.success, `${field.name} at ${limit}`).toBe(true);
      expect(over.success, `${field.name} over ${limit}`).toBe(false);
    }
  });
});

// ── A form the browser posted itself ────────────────────────────────────────

describe('reading a form the browser posted', () => {
  it('reads each field for the shape its kind holds', () => {
    const body = new URLSearchParams([
      ['fullName', 'דנה'], ['services', 'design'], ['services', 'build'], ['services', ''],
      ['termsAccepted', 'yes'], ['newsletter', 'off'], ['rooms', '4'], ['unknown', 'x'],
      [FORM_POST_FIELDS.consent, 'yes'], [FORM_POST_FIELDS.token, 'tkn'], [FORM_POST_FIELDS.returnTo, '/qa/forms/qa-reference?x=1'],
      [FORM_POST_FIELDS.honeypot, ''],
    ]);
    const posted = readFormPost(referenceForm, body);
    expect(posted.values.fullName).toBe('דנה');
    expect(posted.values.services).toEqual(['design', 'build']);
    expect(posted.values.termsAccepted).toBe(true);
    expect(posted.values.newsletter).toBe(false);
    expect(posted.values.existingCustomer).toBe(false);
    expect(posted.values.extras).toEqual([]);
    expect(posted.values.rooms).toBe('4');
    expect('phone' in posted.values).toBe(false);
    expect('unknown' in posted.values).toBe(false);
    expect(posted.meta).toMatchObject({ consentRequired: true, consentMarketing: false, formToken: 'tkn', landingPage: '/qa/forms/qa-reference' });
    expect(posted.honeypot).toBe('');
    expect(posted.returnTo).toBe('/qa/forms/qa-reference?x=1');
  });

  it('treats a file where text belongs as nothing at all', () => {
    const data = new FormData();
    data.append('fullName', new Blob(['<script>'], { type: 'text/html' }), 'evil.html');
    data.append('services', new Blob(['x']), 'x.txt');
    const posted = readFormPost(referenceForm, data);
    expect('fullName' in posted.values).toBe(false);
    expect(posted.values.services).toEqual([]);
  });
});

// ── Reading a stored submission ─────────────────────────────────────────────

describe('showing a submission to a person', () => {
  const stored = {
    fullName: 'דנה כהן', rooms: 3, budget: 12500, startDate: '2026-11-02', visitAt: '2026-11-03T09:05',
    area: 'center', contactTime: 'gone-option', services: ['design', 'build'], existingCustomer: false,
    termsAccepted: true, details: 'שורה ראשונה\nשורה שנייה', companySite: '', oldField: 'ערך ישן', oldFlag: true,
  };

  it('uses the labels and readable values, then the fields the form no longer has', () => {
    const rows = presentSubmission(referenceForm, stored);
    const row = (name: string) => rows.find((r) => r.name === name)!;
    expect(rows.map((r) => r.name).slice(0, 3)).toEqual(['fullName', 'companySite', 'rooms']);
    expect(row('rooms')).toMatchObject({ label: 'מספר חדרים', text: '3', removed: false });
    expect(row('budget').text).toBe('12,500 ₪');
    expect(row('startDate').text).toBe('02.11.2026');
    expect(row('visitAt').text).toBe('03.11.2026, 09:05');
    expect(row('area').text).toBe('מרכז');
    // An option that was removed since: the stored value, not nothing.
    expect(row('contactTime').text).toBe('gone-option');
    expect(row('services')).toMatchObject({ text: 'תכנון ועיצוב, ביצוע', lines: ['תכנון ועיצוב', 'ביצוע'] });
    expect(row('existingCustomer')).toMatchObject({ text: 'לא', empty: false });
    expect(row('termsAccepted').text).toBe('כן');
    expect(row('details').lines).toEqual(['שורה ראשונה', 'שורה שנייה']);
    expect(row('companySite').empty).toBe(true);
    expect(rows.slice(-2).map((r) => [r.name, r.label, r.removed, r.text])).toEqual([
      ['oldField', 'oldField', true, 'ערך ישן'],
      ['oldFlag', 'oldFlag', true, 'כן'],
    ]);
  });

  it('shows a submission whose form is gone, rather than nothing', () => {
    const rows = presentSubmission(undefined, { a: 'x', list: ['p', 'q'], nested: { k: 1 } });
    expect(rows.every((r) => r.removed)).toBe(true);
    expect(rows.map((r) => r.text)).toEqual(['x', 'p, q', '{"k":1}']);
  });

  it('honours a yes/no field\'s own words, and the site\'s locale', () => {
    const field: Field = { kind: 'boolean', name: 'ok', label: 'אישור', onLabel: 'מאושר', offLabel: 'לא מאושר' };
    expect(formatFieldValue(field, true).text).toBe('מאושר');
    expect(formatFieldValue(field, false).text).toBe('לא מאושר');
    const date: Field = { kind: 'date', name: 'd', label: 'תאריך' };
    expect(formatFieldValue(date, '2026-11-02', { locale: 'en-US' }).text).toBe('11/02/2026');
    expect(formatFieldValue(date, 'garbage').text).toBe('garbage');
  });
});

// ── The outcome, carried back ───────────────────────────────────────────────

describe('the sealed outcome of a submission without JavaScript', () => {
  const invalid: FormResult = { status: 'invalid', message: 'חלק מהשדות אינם תקינים.', errors: { phone: 'טלפון – מספר טלפון לא תקין' }, values: { name: 'דנה', phone: '12' } };

  it('opens only for its form, its page and its time', () => {
    const sealed = sealFormResult('contact', '/contact', invalid);
    expect(sealed).not.toContain('דנה');
    expect(Buffer.from(sealed.split('.')[3]!, 'base64url').toString('utf8')).not.toContain('12');
    expect(openFormResult(sealed, 'contact', '/contact')).toEqual(invalid);
    expect(openFormResult(sealed, 'contact', null)).toEqual(invalid);
    expect(openFormResult(sealed, 'other', '/contact')).toBeNull();
    expect(openFormResult(sealed, 'contact', '/services')).toBeNull();
    expect(openFormResult(sealed, 'contact', '/contact', Date.now() + 11 * 60_000)).toBeNull();
    const sent = sealFormResult('contact', '/contact', { status: 'sent' });
    expect(openFormResult(sent, 'contact', '/contact', Date.now() + 60_000)).toEqual({ status: 'sent' });
    expect(openFormResult(sent, 'contact', '/contact', Date.now() + 3 * 60_000)).toBeNull();
  });

  it('cannot be read, altered or replayed as something else', () => {
    const sealed = sealFormResult('contact', '/contact', invalid);
    const parts = sealed.split('.');
    const flipped = Buffer.from(parts[3]!, 'base64url');
    flipped[0] = flipped[0]! ^ 1;
    expect(openFormResult([parts[0], parts[1], parts[2], flipped.toString('base64url')].join('.'), 'contact', '/contact')).toBeNull();
    expect(openFormResult('s1.x.y.z', 'contact', '/contact')).toBeNull();
    expect(openFormResult('', 'contact', '/contact')).toBeNull();
    expect(openFormResult(`v1.${parts.slice(1).join('.')}`, 'contact', '/contact')).toBeNull();
  });

  it('matches a page whatever its address is encoded as', () => {
    const sealed = sealFormResult('contact', '/%D7%A9%D7%99%D7%A8%D7%95%D7%AA', invalid);
    expect(openFormResult(sealed, 'contact', '/שירות')).toEqual(invalid);
  });

  it('fits in a cookie, leaving out the longest text and saying so', () => {
    // Text that does not compress well.
    const long = randomBytes(4000).toString('hex');
    const sealed = sealFormResult('contact', '/contact', { ...invalid, values: { name: 'דנה', message: long } });
    expect(sealed.length).toBeLessThanOrEqual(3800);
    const back = openFormResult(sealed, 'contact', '/contact');
    expect(back && back.status !== 'sent' && back.dropped).toEqual(['message']);
    expect(back && back.status !== 'sent' && back.values).toEqual({ name: 'דנה' });
  });

  it('is what a page reads for its form', async () => {
    const sealed = sealFormResult('contact', '/contact', invalid);
    setRequestContext({ cookies: { [formResultCookieName('contact')]: sealed }, headers: { 'x-pathname': '/contact' } });
    expect(await readFormResult('contact')).toEqual(invalid);
    setRequestContext({ cookies: { [formResultCookieName('contact')]: sealed }, headers: { 'x-pathname': '/' } });
    expect(await readFormResult('contact')).toBeNull();
    setRequestContext({});
    expect(await readFormResult('contact')).toBeNull();
  });
});

// ── The route, both ways in ─────────────────────────────────────────────────

interface PostOptions {
  origin?: string | null;
  referer?: string;
  accept?: string;
  cookie?: string;
  ip?: string;
  contentType?: string;
}

async function post(key: string, body: BodyInit, options: PostOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {
    host: 'test.example.com',
    'x-forwarded-for': options.ip ?? nextIp(),
    accept: options.accept ?? 'text/html,application/xhtml+xml',
  };
  if (options.contentType !== '') headers['content-type'] = options.contentType ?? 'application/x-www-form-urlencoded';
  if (options.origin !== null) headers.origin = options.origin ?? BASE;
  if (options.referer) headers.referer = options.referer;
  if (options.cookie) headers.cookie = options.cookie;
  const cookies = Object.fromEntries((options.cookie ?? '').split(/;\s*/).filter(Boolean).map((pair) => pair.split(/=(.*)/s).slice(0, 2)));
  setRequestContext({ headers, cookies });
  const request = new NextRequest(`${BASE}/api/forms/${key}`, { method: 'POST', headers, body });
  return formRoute.POST(request as never, { params: Promise.resolve({ key }) } as never);
}

/** The result cookie a response set, opened as the page would open it. */
function outcome(response: Response, key: string, path: string): FormResult | null {
  const name = formResultCookieName(key);
  const cookie = response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`));
  if (!cookie) return null;
  return openFormResult(decodeURIComponent(cookie.slice(name.length + 1).split(';')[0]!), key, path);
}

const contactFields = (name: string, extra: Array<[string, string]> = []): URLSearchParams => new URLSearchParams([
  ['name', name], ['phone', '050-1234567'], ['email', 'visitor@example.com'], ['topic', 'quote'], ['message', 'שלום, אשמח להצעה.'],
  ['consent', 'yes'], ['_token', agedToken('contact')], ['_return', '/contact'], ['website', ''],
  ...extra,
]);

const rowsNamed = (name: string) => adminDb().select().from(submissions).where(eq(submissions.displayName, name));

describe('a form posted without JavaScript', () => {
  it('stores the enquiry and sends the browser back to the form, with nothing in the address', async () => {
    const name = `ללא סקריפט ${Date.now()}`;
    const response = await post('contact', contactFields(name));
    expect(response.status).toBe(303);
    const location = response.headers.get('location')!;
    expect(location).toBe('/contact#contact-sent');
    for (const secret of [name, '050-1234567', 'visitor@example.com', 'שלום']) {
      expect(decodeURIComponent(location)).not.toContain(secret);
    }
    expect(response.headers.get('cache-control')).toBe('no-store');
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith(`${formResultCookieName('contact')}=`))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=120/);
    expect(cookie).not.toContain(encodeURIComponent(name));
    expect(outcome(response, 'contact', '/contact')).toEqual({ status: 'sent' });

    const [row] = await rowsNamed(name);
    expect(row?.status).toBe('new');
    expect(row?.spamScore).toBe(0);
    expect(row?.landingPage).toBe('/contact');
    expect(JSON.parse(row!.data)).toEqual({ name, phone: '050-1234567', email: 'visitor@example.com', topic: 'quote', message: 'שלום, אשמח להצעה.' });
  });

  it('comes back with every error and what the visitor typed, and stores nothing', async () => {
    const name = `שגוי ${Date.now()}`;
    const response = await post('contact', new URLSearchParams([
      ['name', name], ['phone', 'abc'], ['email', 'not-an-email'], ['message', 'טקסט שנשמר'], ['consent', 'yes'],
      ['_token', agedToken('contact')], ['_return', '/contact'],
    ]));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/contact#contact-problems');
    const result = outcome(response, 'contact', '/contact');
    expect(result).toMatchObject({
      status: 'invalid',
      errors: { phone: 'טלפון – מספר טלפון לא תקין', email: 'מייל – כתובת מייל לא תקינה' },
      values: { name, phone: 'abc', email: 'not-an-email', message: 'טקסט שנשמר' },
    });
    expect(await rowsNamed(name)).toHaveLength(0);
  });

  it('enforces consent on the server, as the JSON path does', async () => {
    const name = `בלי אישור ${Date.now()}`;
    const fields = contactFields(name);
    fields.delete('consent');
    const response = await post('contact', fields);
    const result = outcome(response, 'contact', '/contact');
    expect(result?.status).toBe('invalid');
    expect(result && result.status !== 'sent' && result.errors[CONSENT_ERROR_KEY]).toBeTruthy();
    expect(await rowsNamed(name)).toHaveLength(0);
  });

  it('answers a bot that filled the trap exactly like a person, and files it as spam', async () => {
    const name = `בוט ${Date.now()}`;
    const response = await post('contact', contactFields(name, [['website', 'https://spam.example']]));
    expect(response.headers.get('location')).toBe('/contact#contact-sent');
    expect(outcome(response, 'contact', '/contact')).toEqual({ status: 'sent' });
    expect((await rowsNamed(name))[0]?.status).toBe('spam');
  });

  it('marks a form sent faster than a person could fill it, without losing it', async () => {
    const name = `מהיר ${Date.now()}`;
    const fields = contactFields(name);
    fields.set('_token', agedToken('contact', 0));
    await post('contact', fields);
    const [row] = await rowsNamed(name);
    expect(row?.spamScore).toBe(60);
    expect(row?.status).toBe('new');
  });

  it('keeps one enquiry for a double submission', async () => {
    const name = `כפול ${Date.now()}`;
    const ip = nextIp();
    await post('contact', contactFields(name), { ip });
    const second = await post('contact', contactFields(name), { ip });
    expect(outcome(second, 'contact', '/contact')).toEqual({ status: 'sent' });
    expect(await rowsNamed(name)).toHaveLength(1);
  });

  it('refuses a form posted from another site, with a page and not a redirect', async () => {
    const name = `ממקור זר ${Date.now()}`;
    for (const origin of ['https://evil.example', null]) {
      const response = await post('contact', contactFields(name), { origin, referer: origin ? `${origin}/x` : undefined });
      expect(response.status).toBe(403);
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('content-type')).toContain('text/html');
      const html = await response.text();
      expect(html).toContain('dir="rtl"');
      expect(html).not.toContain(name);
    }
    expect(await rowsNamed(name)).toHaveLength(0);
    const events = await adminDb().select().from(securityEvents).where(eq(securityEvents.type, 'form.cross_origin'));
    expect(events.length).toBeGreaterThan(0);
  });

  it('holds a browser to the same rate limit, and keeps the visitor\'s text when it trips', async () => {
    const ip = nextIp();
    const stamp = Date.now();
    for (let i = 0; i < 5; i += 1) await post('contact', contactFields(`קצב ${stamp} ${i}`), { ip });
    const name = `קצב ${stamp} נחסם`;
    const response = await post('contact', contactFields(name), { ip });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/contact#contact-problems');
    const result = outcome(response, 'contact', '/contact');
    expect(result).toMatchObject({ status: 'failed', message: expect.stringContaining('יותר מדי פניות') });
    expect(result && result.status !== 'sent' && result.values.name).toBe(name);
    expect(await rowsNamed(name)).toHaveLength(0);
  });

  it('refuses a body past the ceiling without reading it all', async () => {
    const name = `ארוך ${Date.now()}`;
    // Too long to read, so the page it came from is known only from the browser's Referer.
    const response = await post('contact', contactFields(name, [['message', 'א'.repeat(70 * 1024)]]), { referer: `${BASE}/contact` });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/contact#contact-problems');
    expect(outcome(response, 'contact', '/contact')).toMatchObject({ status: 'failed', message: expect.stringContaining('ארוכה מדי') });
    expect(await rowsNamed(name)).toHaveLength(0);
  });

  it('never sends the browser anywhere but a page of this site', async () => {
    const cases: Array<[string, string | undefined, string]> = [
      ['//evil.example/x', undefined, '/'],
      ['https://evil.example/x', `${BASE}/services`, '/services'],
      ['/\\evil.example', undefined, '/'],
      ['/api/forms/contact', `${BASE}/contact`, '/contact'],
      ['/contact?name=leak#frag', undefined, '/contact'],
      ['', `${BASE}/about-us?utm_source=x`, '/about-us'],
    ];
    for (const [named, referer, expected] of cases) {
      const fields = contactFields(`יעד ${Date.now()} ${named}`);
      fields.set('_return', named);
      const response = await post('contact', fields, { referer });
      expect(response.headers.get('location')?.split('#')[0], named).toBe(expected);
    }
  });

  it('answers JSON to a caller that sends a form and asks for JSON', async () => {
    const name = `טופס עם JSON ${Date.now()}`;
    const response = await post('contact', contactFields(name), { accept: 'application/json' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const bad = await post('contact', new URLSearchParams([['name', '']]), { accept: 'application/json' });
    expect(bad.status).toBe(422);
    expect((await bad.json() as { errors: Record<string, string> }).errors.name).toBe('שם – שדה חובה');
  });

  it('reads a multipart form too, and a file in a text field is no answer', async () => {
    const data = new FormData();
    for (const [key, value] of contactFields(`מרובה חלקים ${Date.now()}`)) data.append(key, value);
    data.set('name', new Blob(['<b>x</b>']), 'x.html');
    const response = await post('contact', data, { contentType: '' });
    const result = outcome(response, 'contact', '/contact');
    expect(result && result.status !== 'sent' && result.errors.name).toBe('שם – שדה חובה');
  });

  it('answers an unknown form with a page, not JSON', async () => {
    const response = await post('no-such-form', contactFields('x'));
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('text/html');
  });

  it('stores a form of every kind with the type each value means', async () => {
    const name = `ייחוס ${Date.now()}`;
    const response = await post(REFERENCE_FORM_KEY, new URLSearchParams([
      ['fullName', name], ['phone', '052-7654321'], ['email', 'Ref@Example.com'], ['companySite', 'www.example.co.il'],
      ['rooms', '4'], ['budget', '7,500'], ['startDate', '2026-12-01'], ['visitAt', '2026-12-02T08:15'],
      ['area', 'north'], ['contactTime', 'evening'], ['services', 'maintenance'], ['services', 'design'],
      ['existingCustomer', 'yes'], ['termsAccepted', 'yes'], ['details', 'שורה\nועוד שורה'],
      ['consent', 'yes'], ['_token', agedToken(REFERENCE_FORM_KEY)], ['_return', '/qa/forms/qa-reference'],
    ]));
    expect(response.headers.get('location')).toBe('/qa/forms/qa-reference#qa-reference-sent');
    const [row] = await rowsNamed(name);
    expect(JSON.parse(row!.data)).toEqual({
      fullName: name, phone: '052-7654321', email: 'ref@example.com', companySite: 'https://www.example.co.il',
      rooms: 4, budget: 7500, startDate: '2026-12-01', visitAt: '2026-12-02T08:15', area: 'north', contactTime: 'evening',
      services: ['design', 'maintenance'], extras: [], existingCustomer: true, newsletter: false, termsAccepted: true,
      details: 'שורה\nועוד שורה',
    });
    expect(row?.contact).toBe('052-7654321 · ref@example.com');
  });

  it('keeps the visitor\'s choices when a form of every kind comes back', async () => {
    const response = await post(REFERENCE_FORM_KEY, new URLSearchParams([
      ['fullName', 'חוזר'], ['phone', '052-7654321'], ['rooms', '40'], ['startDate', '2026-02-30'], ['area', 'north'],
      ['services', 'build'], ['newsletter', 'yes'], ['consent', 'yes'],
      ['_token', agedToken(REFERENCE_FORM_KEY)], ['_return', '/qa/forms/qa-reference'],
    ]));
    const result = outcome(response, REFERENCE_FORM_KEY, '/qa/forms/qa-reference');
    expect(result).toMatchObject({
      status: 'invalid',
      errors: {
        rooms: 'מספר חדרים – לא יותר מ-12',
        startDate: 'תאריך התחלה רצוי – תאריך לא תקין',
        termsAccepted: 'קראתי ואני מסכים/ה לתנאי השירות – יש לסמן כדי להמשיך',
      },
      values: { fullName: 'חוזר', rooms: '40', services: ['build'], newsletter: true, termsAccepted: false },
    });
  });
});

describe('the JSON path, as the form\'s script uses it', () => {
  const json = (key: string, body: unknown, options: PostOptions = {}) =>
    post(key, JSON.stringify(body), { contentType: 'application/json', accept: 'application/json', ...options });

  it('answers as before', async () => {
    const name = `JSON ${Date.now()}`;
    const ok = await json('contact', {
      values: { name, phone: '050-1234567' }, meta: { formToken: agedToken('contact'), consentRequired: true }, honeypot: '',
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect(ok.headers.getSetCookie()).toEqual([]);
    const bad = await json('contact', { values: { name: '' }, meta: { consentRequired: true } });
    expect(bad.status).toBe(422);
    expect(await json('contact', 'not an object')).toHaveProperty('status', 400);
  });

  it('takes typed values from the script and stores them typed', async () => {
    const name = `JSON ייחוס ${Date.now()}`;
    const response = await json(REFERENCE_FORM_KEY, {
      values: {
        fullName: name, phone: '052-7654321', rooms: 2, startDate: '2026-12-01', area: 'south',
        services: ['build'], termsAccepted: true, newsletter: true, budget: '',
      },
      meta: { formToken: agedToken(REFERENCE_FORM_KEY), consentRequired: true },
      honeypot: '',
    });
    expect(response.status).toBe(200);
    const data = JSON.parse((await rowsNamed(name))[0]!.data) as Record<string, unknown>;
    expect(data).toMatchObject({ rooms: 2, services: ['build'], termsAccepted: true, newsletter: true, existingCustomer: false });
  });

  it('forgets a waiting no-script result once the form is answered by script', async () => {
    const name = formResultCookieName('contact');
    const sealed = sealFormResult('contact', '/contact', { status: 'invalid', message: 'x', errors: {}, values: {} });
    const response = await json('contact', {
      values: { name: `ניקוי ${Date.now()}`, phone: '050-1234567' }, meta: { formToken: agedToken('contact'), consentRequired: true },
    }, { cookie: `${name}=${sealed}` });
    const cleared = response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`));
    expect(cleared).toMatch(/Max-Age=0/);
  });
});

describe('submitting through the service', () => {
  it('counts links typed into free text, not the address a field asks for', async () => {
    const name = `קישורים ${Date.now()}`;
    const result = await submitForm(REFERENCE_FORM_KEY, {
      fullName: name, phone: '052-7654321', rooms: 2, startDate: '2026-12-01', area: 'south', services: ['build'],
      termsAccepted: true, companySite: 'https://example.co.il', details: 'ראו https://a.example ו-https://b.example',
    }, { formToken: agedToken(REFERENCE_FORM_KEY), consentRequired: true }, { ipHash: 'links' });
    expect(result.ok).toBe(true);
    expect((await rowsNamed(name))[0]?.spamScore).toBe(0);
  });
});
