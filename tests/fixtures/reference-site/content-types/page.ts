// Test fixture: part of the reference site's content types (see ./index.ts),
// not `src/site/content-types/page.ts`.
import type { ContentTypeDefinition } from '@core/content/types';
import { faqField } from './sections';

/**
 * PAGE — a simple content page rendered by `src/app/(site)/[slug]/page.tsx`
 * with a clean article layout.
 *
 * Use it for pages whose value is the text: policy, accessibility statement,
 * terms, a short "how we work". A page that deserves its own design gets a
 * real route file and its own singleton type instead — see the skill.
 */
export const page: ContentTypeDefinition = {
  name: 'page',
  kind: 'collection',
  label: { singular: 'עמוד', plural: 'עמודים' },
  description: 'עמודי תוכן פשוטים: מדיניות פרטיות, תקנון, הצהרת נגישות, עמודי מידע.',
  icon: 'document',
  route: { pattern: '/[slug]', sitemap: true, priority: 0.5, changeFrequency: 'yearly' },
  seo: { enabled: true, descriptionFrom: 'lead', imageFrom: 'image', structuredDataType: 'WebPage' },
  admin: {
    group: 'content',
    listFields: ['title', 'slug', 'status', 'updatedAt'],
    searchFields: ['title'],
    createLabel: 'עמוד חדש',
    emptyState: {
      title: 'אין עדיין עמודים',
      body: 'כאן נמצאים עמודי התוכן הפשוטים של האתר – מדיניות פרטיות, תקנון, הצהרת נגישות ועמודי מידע.',
    },
  },
  fields: [
    { kind: 'textarea', name: 'lead', label: 'פסקת פתיחה', rows: 2, maxLength: 300,
      help: 'משפט או שניים שמסבירים על מה העמוד. מופיע מתחת לכותרת, ומשמש כברירת מחדל לתיאור בגוגל.' },
    { kind: 'media', name: 'image', label: 'תמונה', sizeHint: 'לרוחב, 1600 פיקסלים ומעלה.',
      help: 'אופציונלי. בעמוד טקסט משפטי בדרך כלל עדיף בלי.' },
    { kind: 'richtext', name: 'body', label: 'תוכן העמוד', required: true, rows: 22,
      help: 'הטקסט המלא. אפשר כותרות משנה, רשימות, קישורים והדגשות. פסקאות קצרות נקראות טוב יותר.' },
    faqField({ help: 'אופציונלי. שאלות שמתאימות לנושא העמוד, מוצגות בתחתיתו.' }),
    { kind: 'boolean', name: 'showContactCta', label: 'הצגת הזמנה ליצירת קשר בסוף', default: false,
      onLabel: 'מוצגת', offLabel: 'מוסתרת',
      help: 'לא מתאים לעמודים משפטיים.' },
  ],
};
