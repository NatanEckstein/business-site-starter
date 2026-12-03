import type { ContentTypeDefinition } from '@core/content/types';
import { faqField, testimonialsField } from './sections';

/**
 * HOME — a singleton: exactly one entry, rendered by `src/app/(site)/page.tsx`.
 *
 * The fields mirror the sections that page actually renders. When you redesign
 * the homepage, change both together: a field nobody renders is a field the
 * owner will fill in and then wonder why nothing happened.
 */
export const home: ContentTypeDefinition = {
  name: 'home',
  kind: 'singleton',
  label: { singular: 'דף הבית', plural: 'דף הבית' },
  description: 'הטקסטים והתמונות של דף הבית.',
  icon: 'home',
  route: { pattern: '/', sitemap: true, priority: 1, changeFrequency: 'weekly' },
  seo: { enabled: true, descriptionFrom: 'heroLead', imageFrom: 'heroImage', structuredDataType: 'WebPage' },
  admin: { group: 'content' },
  fields: [
    {
      kind: 'text', name: 'heroKicker', label: 'שורת פתיחה קצרה', width: 'full', maxLength: 60,
      section: 'ראש הדף',
      help: 'משפט קצר מעל הכותרת הראשית. טוב למקם את העסק: "שיפוצים בירושלים מאז 2009". אפשר להשאיר ריק.',
    },
    {
      kind: 'text', name: 'heroTitle', label: 'כותרת ראשית', required: true, maxLength: 90, section: 'ראש הדף',
      help: 'הדבר הראשון שקוראים. אמור מה העסק עושה עבור הלקוח, לא איזה עסק אתה. משפט אחד, בלי סימן קריאה.',
    },
    {
      kind: 'textarea', name: 'heroLead', label: 'פסקת פתיחה', rows: 3, maxLength: 320, section: 'ראש הדף',
      help: 'שתיים־שלוש שורות שמסבירות למי זה מתאים ומה קורה הלאה. זה גם התיאור שיופיע בגוגל אם לא הגדרת אחר.',
    },
    {
      kind: 'media', name: 'heroImage', label: 'תמונה ראשית', section: 'ראש הדף',
      sizeHint: 'לרוחב, 1600×1000 ומעלה. תמונה אמיתית מהעסק עדיפה תמיד על תמונת סטוק.',
      help: 'התמונה הראשונה שרואים. אם אין תמונה טובה, עדיף בלי – ראש דף נקי עדיף על תמונה גנרית.',
    },
    {
      kind: 'group', name: 'primaryCta', label: 'כפתור ראשי', section: 'ראש הדף',
      help: 'הפעולה שאתה הכי רוצה שיעשו.',
      of: [
        { kind: 'text', name: 'label', label: 'טקסט הכפתור', width: 'half', placeholder: 'קביעת שיחה' },
        { kind: 'destination', name: 'href', label: 'לאן הכפתור מוביל', width: 'half' },
      ],
    },
    {
      kind: 'group', name: 'secondaryCta', label: 'כפתור משני', section: 'ראש הדף',
      help: 'למי שעדיין לא מוכן לפנות. למשל "איך אנחנו עובדים". ריק = בלי כפתור שני.',
      of: [
        { kind: 'text', name: 'label', label: 'טקסט הכפתור', width: 'half' },
        { kind: 'destination', name: 'href', label: 'לאן הכפתור מוביל', width: 'half' },
      ],
    },

    {
      kind: 'text', name: 'introTitle', label: 'כותרת מקטע ההסבר', section: 'הסבר קצר',
      help: 'מה הלקוח צריך להבין מיד אחרי ראש הדף.',
    },
    {
      kind: 'richtext', name: 'introBody', label: 'טקסט ההסבר', rows: 8, section: 'הסבר קצר',
      help: 'שתיים־שלוש פסקאות בגובה העיניים. בלי סופרלטיבים, עם מה שבאמת קורה בעבודה מולך.',
    },

    {
      kind: 'list', name: 'highlights', label: 'נקודות מפתח', addLabel: 'הוספת נקודה', itemLabelField: 'title',
      maxItems: 6, section: 'נקודות מפתח',
      help: 'שלוש עד ארבע נקודות. לא תכונות – תוצאות עבור הלקוח. אם אתה מתקשה לכתוב ארבע אמיתיות, שלוש מספיקות.',
      of: [
        { kind: 'text', name: 'title', label: 'כותרת', required: true, width: 'half' },
        { kind: 'icon', name: 'icon', label: 'אייקון', width: 'half', help: 'בחר סמל חזותי שמתאים למשמעות הנקודה. ריק = בלי אייקון.' },
        { kind: 'textarea', name: 'body', label: 'הסבר', rows: 2, maxLength: 220 },
      ],
    },

    {
      kind: 'boolean', name: 'showServices', label: 'הצגת מקטע שירותים', default: true, section: 'מקטעים',
      onLabel: 'מוצג', offLabel: 'מוסתר',
      help: 'מציג את השירותים המסומנים כמודגשים (או את כולם, אם לא סומן אף אחד). בלי שירותים שפורסמו המקטע לא מוצג.',
    },
    {
      kind: 'text', name: 'servicesTitle', label: 'כותרת מקטע השירותים', section: 'מקטעים', placeholder: 'מה אנחנו עושים',
      showWhen: { field: 'showServices', equals: [true] },
      help: 'ריק = "מה אנחנו עושים".',
    },
    {
      kind: 'boolean', name: 'showPosts', label: 'הצגת כתבות אחרונות', default: false, section: 'מקטעים',
      onLabel: 'מוצג', offLabel: 'מוסתר',
      help: 'כדאי רק כשיש בלוג פעיל עם שלוש כתבות לפחות. בלי כתבות שפורסמו המקטע לא מוצג.',
    },
    {
      kind: 'text', name: 'postsTitle', label: 'כותרת מקטע הכתבות', section: 'מקטעים', placeholder: 'מהבלוג',
      showWhen: { field: 'showPosts', equals: [true] },
      help: 'ריק = "מהבלוג".',
    },

    testimonialsField(),
    {
      kind: 'text', name: 'testimonialsTitle', label: 'כותרת מקטע ההמלצות', section: 'המלצות', placeholder: 'מה לקוחות אומרים',
      help: 'ריק = "מה לקוחות אומרים". המקטע מוצג רק כשיש המלצה מאושרת.',
    },
    faqField(),
    {
      kind: 'text', name: 'faqTitle', label: 'כותרת מקטע השאלות', section: 'שאלות נפוצות', placeholder: 'שאלות נפוצות',
      help: 'ריק = "שאלות נפוצות". המקטע מוצג רק כשיש שאלות.',
    },

    {
      kind: 'text', name: 'closingTitle', label: 'כותרת סיום', section: 'סיום הדף',
      help: 'הזמנה אחת לפעולה בסוף הדף. אחת – לא שלוש.',
    },
    {
      kind: 'textarea', name: 'closingBody', label: 'טקסט סיום', rows: 2, maxLength: 240, section: 'סיום הדף' },
  ],
};
