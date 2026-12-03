import type { Field } from '@core/content/fields';

/**
 * LIVE FIELD VALIDATION.
 *
 * The same rules the Zod schema enforces on write, said out loud while the
 * person is typing. Two requirements shape this file:
 *   • Every message is Hebrew and says what a correct value looks like — an
 *     error that only reports failure teaches nothing.
 *   • A rule here must not be stricter than the server's, or the form would
 *     refuse a value the engine would happily store.
 *
 * Kept separate from the widget so it can be tested against the schema rules.
 */
export function liveFieldError(field: Field, value: string): string {
  if (!value) return '';
  if ('pattern' in field && field.pattern && !new RegExp(field.pattern).test(value)) {
    return field.patternMessage ?? 'מבנה הערך אינו תקין.';
  }
  switch (field.kind) {
    case 'color':
      return /^#[0-9a-fA-F]{6}$/.test(value) ? '' : 'יש להזין צבע בשישה תווים, למשל #325b92.';
    case 'email':
      return /^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(value) ? '' : 'כתובת מייל צריכה להיראות כמו name@example.com.';
    case 'phone':
      return /^[+0-9()\-\s]{6,}$/.test(value) ? '' : 'מספר טלפון יכול להכיל ספרות, רווחים, מקפים, סוגריים ו-+ בלבד.';
    case 'url':
      return /^https?:\/\/[^\s]+\.[^\s]+/i.test(value)
        ? ''
        : 'נדרשת כתובת מלאה (URL) שמתחילה ב-https:// וכוללת שם אתר, למשל https://example.com/page.';
    case 'slug':
      return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
        ? ''
        : 'מזהה הכתובת (Slug) יכול להכיל אותיות אנגליות קטנות, ספרות ומקפים בלבד.';
    case 'destination':
      return /^(https?:\/\/|mailto:|tel:|\/|#)/i.test(value)
        ? ''
        : 'יעד יכול להיות דף באתר (מתחיל ב-/), מקטע (מתחיל ב-#), כתובת מלאה (URL), מייל או טלפון.';
    default:
      return '';
  }
}
