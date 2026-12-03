// Test fixture: part of the reference site's content types (see ./index.ts),
// not `src/site/content-types/post.ts`.
import type { ContentTypeDefinition } from '@core/content/types';

/**
 * POST — articles, updates, guides. Drives /blog and /blog/[slug].
 *
 * A blog is worth having only when someone will actually write. If the client
 * will not, remove this type and the /blog routes rather than shipping an empty
 * section.
 */
export const post: ContentTypeDefinition = {
  name: 'post',
  kind: 'collection',
  label: { singular: 'כתבה', plural: 'כתבות' },
  description: 'כתבות, מדריכים ועדכונים.',
  icon: 'pencil',
  route: { pattern: '/blog/[slug]', sitemap: true, priority: 0.6, changeFrequency: 'monthly' },
  seo: { enabled: true, descriptionFrom: 'excerpt', imageFrom: 'cover', structuredDataType: 'Article' },
  admin: {
    group: 'content',
    featurable: true,
    listFields: ['title', 'status', 'publishedAt', 'updatedAt'],
    searchFields: ['title', 'excerpt'],
    createLabel: 'כתבה חדשה',
    defaultSort: { field: 'publishedAt', dir: 'desc' },
    emptyState: {
      title: 'אין עדיין כתבות',
      body: 'כתבה טובה עונה על שאלה אמיתית שלקוחות שואלים. הבלוג והקישור אליו בתפריט מופיעים באתר רק אחרי שמפרסמים כתבה ראשונה.',
    },
  },
  fields: [
    { kind: 'textarea', name: 'excerpt', label: 'תקציר', required: true, rows: 2, maxLength: 220,
      help: 'שתי שורות שגורמות לרצות לקרוא. מופיע ברשימת הכתבות ובתוצאות החיפוש.' },
    { kind: 'media', name: 'cover', label: 'תמונה ראשית', sizeHint: 'לרוחב, 1600×900.',
      help: 'מופיעה בראש הכתבה, ברשימה ובשיתופים.' },
    { kind: 'date', name: 'displayDate', label: 'תאריך לתצוגה', width: 'half',
      help: 'ריק = תאריך הפרסום בפועל.' },
    { kind: 'relation', name: 'categories', label: 'קטגוריות', to: 'category', many: true, maxItems: 3,
      help: 'בחר נושאים מרכזיים מתוך הקטגוריות המנוהלות. אפשר ליצור קטגוריה חדשה במסך קטגוריות בלוג.' },
    { kind: 'richtext', name: 'body', label: 'גוף הכתבה', required: true, rows: 24,
      help: 'כותרות משנה כל כמה פסקאות עוזרות לקריאה במובייל ולהבנה של גוגל.' },
    { kind: 'relation', name: 'relatedService', label: 'שירות קשור', to: 'service',
      section: 'קישורים',
      help: 'מוצג בסוף הכתבה כהמשך טבעי. אופציונלי.' },
  ],
};
