/**
 * TEST FIXTURE: THE REFERENCE SITE, not the site this repository builds.
 *
 * The engine's tests (the `engine` project in vitest.config.ts) read this
 * file as `@site/forms`. It is a frozen copy of the template's example
 * `src/site/forms.ts`, so the engine's guarantees stay tested against a model
 * that does not move when a site renames, removes or changes its own content
 * types, routes, settings or forms. To build or change a site, edit
 * `src/site/`, never this. Change this only together with the engine tests
 * that rely on it. The comments below are the example's own.
 */
import type { FormDefinition } from '@core/forms/types';

/**
 * FORMS.
 *
 * Declaring a form here gives you the rendered form, validation, spam
 * protection, storage, the admin inbox, e-mail notification and CSV export.
 * Keep forms short: every extra field costs submissions.
 */
export const forms: FormDefinition[] = [
  {
    key: 'contact',
    label: 'טופס יצירת קשר',
    description: 'הטופס הראשי של האתר. הפניות מגיעות למסך "פניות".',
    displayNameField: 'name',
    contactFields: ['phone', 'email'],
    submitLabel: 'שליחת הפנייה',
    success: {
      title: 'הפנייה נשלחה',
      body: 'קיבלנו את הפרטים ונחזור אליך בהקדם. אם זה דחוף, אפשר גם להתקשר או לשלוח וואטסאפ.',
    },
    consent: {
      requiredLabel: 'אני מאשר/ת שתחזרו אליי בעקבות הפנייה.',
      marketingLabel: 'אשמח לקבל עדכונים ומידע מקצועי מדי פעם.',
    },
    notify: { email: true },
    antiSpam: { honeypot: true, minSeconds: 3, maxLinks: 2 },
    fields: [
      { kind: 'text', name: 'name', label: 'שם', required: true, width: 'half', maxLength: 80,
        placeholder: 'איך לפנות אליך' },
      { kind: 'phone', name: 'phone', label: 'טלפון', required: true, width: 'half', ltr: true,
        placeholder: '050-0000000',
        help: 'הדרך המהירה ביותר לחזור אליך.' },
      { kind: 'email', name: 'email', label: 'מייל', width: 'half', ltr: true,
        help: 'אופציונלי, אם אתה מעדיף שנחזור במייל.' },
      { kind: 'select', name: 'topic', label: 'הנושא', width: 'half',
        options: [
          { value: 'quote', label: 'בקשת הצעת מחיר' },
          { value: 'question', label: 'שאלה כללית' },
          { value: 'service', label: 'שירות ללקוח קיים' },
          { value: 'other', label: 'אחר' },
        ] },
      { kind: 'textarea', name: 'message', label: 'איך נוכל לעזור?', rows: 5, maxLength: 2000,
        placeholder: 'כמה מילים על מה שאתה צריך',
        help: 'ככל שתפרט יותר, כך התשובה הראשונה תהיה מדויקת יותר.' },
    ],
  },
];
