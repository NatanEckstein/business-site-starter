// Test fixture: part of the reference site's content types (see ./index.ts),
// not `src/site/content-types/service.ts`.
import type { ContentTypeDefinition } from '@core/content/types';
import { faqField, testimonialsField } from './sections';

/**
 * SERVICE — what the business sells. One entry per service, each with its own
 * page at /services/[slug].
 *
 * If the business sells products, projects or courses rather than services,
 * rename this type (or add another next to it) rather than forcing the wrong
 * words onto the owner.
 */
export const service: ContentTypeDefinition = {
  name: 'service',
  kind: 'collection',
  label: { singular: 'שירות', plural: 'שירותים' },
  description: 'השירותים שהעסק מציע. כל שירות מקבל עמוד משלו.',
  icon: 'hammer',
  route: { pattern: '/services/[slug]', sitemap: true, priority: 0.8, changeFrequency: 'monthly' },
  seo: { enabled: true, descriptionFrom: 'summary', imageFrom: 'image', structuredDataType: 'Service' },
  admin: {
    group: 'content',
    sortable: true,
    featurable: true,
    listFields: ['title', 'status', 'featured', 'updatedAt'],
    searchFields: ['title', 'summary'],
    createLabel: 'שירות חדש',
    defaultSort: { field: 'sortOrder', dir: 'asc' },
    emptyState: {
      title: 'עדיין לא הוגדרו שירותים',
      body: 'כל שירות מקבל עמוד משלו ומופיע ברשימת השירותים. עמוד השירותים והקישור אליו בתפריט מופיעים באתר רק אחרי שמפרסמים שירות ראשון.',
    },
  },
  fields: [
    { kind: 'textarea', name: 'summary', label: 'תקציר', required: true, rows: 2, maxLength: 220,
      help: 'משפט אחד או שניים שמסבירים מה השירות. מופיע ברשימת השירותים ובתוצאות החיפוש.' },
    { kind: 'icon', name: 'icon', label: 'אייקון', width: 'half',
      help: 'בחר סמל חזותי שיופיע בכרטיס השירות. אם אין תמונה מתאימה, אייקון יכול לעזור בזיהוי.' },
    { kind: 'media', name: 'image', label: 'תמונה', sizeHint: 'לרוחב, 1600×1000 ומעלה.',
      help: 'תמונה מהעבודה עצמה. תמונת סטוק גנרית מזיקה יותר משהיא עוזרת.' },
    { kind: 'richtext', name: 'body', label: 'תיאור מלא', rows: 16,
      help: 'מה כולל השירות, איך הוא מתנהל, ומה הלקוח מקבל בסוף. כתוב כמו שהיית מסביר בטלפון.' },
    { kind: 'list', name: 'includes', label: 'מה כלול', addLabel: 'הוספת שורה', itemLabelField: 'text', maxItems: 12,
      help: 'רשימה קצרה וקונקרטית. "ליווי עד קבלת טופס 4" אומר יותר מ"שירות מקצועי".',
      of: [{ kind: 'text', name: 'text', label: 'שורה', required: true }] },
    { kind: 'list', name: 'steps', label: 'שלבי העבודה', addLabel: 'הוספת שלב', itemLabelField: 'title', maxItems: 8,
      section: 'תהליך',
      help: 'איך זה עובד בפועל, משלב הפנייה ועד הסיום. מפחית חשש ומייצר ציפייה נכונה.',
      of: [
        { kind: 'text', name: 'title', label: 'שם השלב', required: true, width: 'half' },
        { kind: 'textarea', name: 'body', label: 'מה קורה בשלב', rows: 2, maxLength: 240 },
      ] },
    { kind: 'text', name: 'priceNote', label: 'הערת מחיר', section: 'מסחרי',
      help: 'למשל "החל מ-‎1,200 ₪" או "הצעת מחיר אחרי סיור". ריק = בלי אזכור מחיר.' },
    { kind: 'group', name: 'cta', label: 'הזמנה לפעולה', section: 'מסחרי',
      help: 'מה לעשות עכשיו. ריק = הכפתור הכללי של האתר.',
      of: [
        { kind: 'text', name: 'label', label: 'טקסט', width: 'half' },
        { kind: 'destination', name: 'href', label: 'לאן הכפתור מוביל', width: 'half' },
      ] },
    testimonialsField(),
    faqField({ help: 'שאלות על השירות הזה, עם תשובה ישרה. מוצגות בתחתית עמוד השירות.' }),
  ],
};
