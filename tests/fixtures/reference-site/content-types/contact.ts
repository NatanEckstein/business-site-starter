// Test fixture: part of the reference site's content types (see ./index.ts),
// not `src/site/content-types/contact.ts`.
import type { ContentTypeDefinition } from '@core/content/types';

/** CONTACT — the words on the contact page. The form itself is declared in
 *  `src/site/forms.ts`; the page is designed in `src/app/(site)/contact`. */
export const contact: ContentTypeDefinition = {
  name: 'contact',
  kind: 'singleton',
  label: { singular: 'עמוד יצירת קשר', plural: 'עמוד יצירת קשר' },
  description: 'הכותרת, ההסבר ותוכן הצד של עמוד יצירת הקשר.',
  icon: 'phone',
  route: { pattern: '/contact', sitemap: true, priority: 0.9, changeFrequency: 'yearly' },
  seo: { enabled: true, descriptionFrom: 'lead', structuredDataType: 'ContactPage' },
  admin: { group: 'content' },
  fields: [
    { kind: 'text', name: 'heading', label: 'כותרת העמוד', required: true, maxLength: 70,
      help: 'ישירה ומזמינה. "דברו איתנו" עובד טוב יותר מ"צור קשר".' },
    { kind: 'textarea', name: 'lead', label: 'פסקת פתיחה', rows: 3, maxLength: 320,
      help: 'מה קורה אחרי שממלאים את הטופס ותוך כמה זמן חוזרים. זה מה שמוריד את החשש לפנות.' },
    { kind: 'list', name: 'reassurances', label: 'נקודות הרגעה', addLabel: 'הוספת נקודה', itemLabelField: 'text', maxItems: 4,
      help: 'למשל "חוזרים תוך יום עסקים אחד" או "השיחה הראשונה ללא עלות". רק דברים שאתה באמת עומד בהם.',
      of: [{ kind: 'text', name: 'text', label: 'נקודה', required: true }] },
    { kind: 'boolean', name: 'showMap', label: 'הצגת מפה', default: false, onLabel: 'מוצגת', offLabel: 'מוסתרת',
      help: 'רלוונטי רק אם יש כתובת פיזית שלקוחות מגיעים אליה. דורש קישור למפה בהגדרות יצירת הקשר.' },
    { kind: 'richtext', name: 'notes', label: 'הערות נוספות', rows: 6,
      help: 'אופציונלי. למשל אזור שירות, שעות פעילות חריגות או הנחיות הגעה.' },
  ],
};
