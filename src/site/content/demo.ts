import { defineContent, ref } from '@core/content/sync/declare';

/**
 * THE TEMPLATE'S EXAMPLE SITE: two services, a blog category with two posts,
 * an "about" page, FAQ sections and an example testimonial that stays hidden
 * until marked approved, on top of the starting content (`./index.ts`). Every
 * text says it is an example; nothing in it is a fact about a real business.
 *
 * Loaded only with `--demo`: `npm run setup`, the browser tests' database
 * (`npm run db:seed -- --demo` in CI) and a site deployed as a demonstration. The
 * browser tests read its entries and its example business name, so keep it
 * while they do; a real site's content goes in `./index.ts`.
 */
const EXAMPLE = 'זהו טקסט לדוגמה של התבנית. מחליפים אותו בממשק הניהול.';

export const demoContent = defineContent({
  settings: {
    business: {
      name: 'עסק לדוגמה',
      tagline: 'אתר דוגמה של התבנית – מחליפים את השם והטקסטים בפרטי העסק האמיתיים.',
      shortDescription: 'אתר לדוגמה שנבנה מתבנית לאתר עסקי בעברית. השם, הטקסטים והשירותים כאן הם דוגמה בלבד.',
    },
    navigation: {
      header: [
        { label: 'שירותים', href: '/services' },
        { label: 'בלוג', href: '/blog' },
        { label: 'אודות', href: '/about' },
        { label: 'יצירת קשר', href: '/contact' },
      ],
    },
  },
  entries: {
    category: [
      { slug: 'guides', title: 'מדריכים', data: { description: 'כתבות שמסבירות איך דברים עובדים. קטגוריה לדוגמה.' } },
    ],
    service: [
      {
        slug: 'example-service', title: 'שירות לדוגמה', featured: true,
        data: {
          summary: `משפט אחד שמסביר מה השירות נותן ללקוח. ${EXAMPLE}`,
          icon: 'spark',
          body: `## מה השירות כולל\n\nכאן מתארים את השירות כמו שמסבירים אותו בטלפון: למי הוא מתאים, איך הוא מתנהל ומה הלקוח מקבל בסוף.\n\n${EXAMPLE}`,
          includes: [{ text: 'שורה ראשונה: מה כלול' }, { text: 'שורה שנייה: מה כלול' }],
          steps: [
            { title: 'פנייה', body: 'הלקוח משאיר פרטים באתר או מתקשר.' },
            { title: 'שיחת היכרות', body: 'מבינים מה צריך ומה אפשר להציע.' },
            { title: 'ביצוע', body: 'העבודה עצמה, עם עדכונים לאורך הדרך.' },
          ],
          faqs: [
            { question: 'שאלה לדוגמה על השירות?', answer: `תשובה ישרה וקצרה. ${EXAMPLE}` },
          ],
          testimonials: [
            // Hidden on the site: an example of the field, not a testimonial.
            { quote: 'ציטוט לדוגמה. המלצה מוצגת באתר רק אחרי שמסמנים שהלקוח אישר אותה.', name: 'שם הממליץ', role: '', approved: false },
          ],
        },
      },
      {
        slug: 'second-service', title: 'שירות נוסף לדוגמה',
        data: {
          summary: `שירות שני, כדי שרשימת השירותים תיראה כמו באתר אמיתי. ${EXAMPLE}`,
          icon: 'hammer',
          body: `תיאור קצר של השירות השני.\n\n${EXAMPLE}`,
          includes: [], steps: [], faqs: [], testimonials: [],
        },
      },
    ],
    post: [
      {
        slug: 'first-post', title: 'איך כותבים כתבה ראשונה',
        data: {
          excerpt: 'כתבה לדוגמה: מה כדאי לכתוב בבלוג של עסק קטן, ואיך להתחיל מהשאלה שלקוחות שואלים הכי הרבה.',
          body: `## להתחיל משאלה אמיתית\n\nהשאלה שחוזרת הכי הרבה בטלפון היא נושא טוב לכתבה הראשונה.\n\n## כותרות משנה\n\nכותרת כל כמה פסקאות עוזרת לקריאה בטלפון.\n\n${EXAMPLE}`,
          categories: [ref('category', 'guides')],
          cover: null, displayDate: '', relatedService: null,
        },
      },
      {
        slug: 'second-post', title: 'כתבה שנייה לדוגמה',
        data: {
          excerpt: 'כתבה נוספת, כדי שרשימת הבלוג ועמוד הקטגוריה ייראו כמו באתר אמיתי.',
          body: `טקסט קצר לכתבה השנייה.\n\n${EXAMPLE}`,
          categories: [ref('category', 'guides')],
          cover: null, displayDate: '', relatedService: null,
        },
      },
    ],
    page: [
      {
        slug: 'about', title: 'אודות',
        data: {
          lead: 'עמוד כללי לדוגמה: מי עומד מאחורי העסק ואיך הוא עובד.',
          body: `## מי אנחנו\n\nכאן מספרים על העסק במילים פשוטות. עובדות אמיתיות בלבד: בלי מספרים, פרסים או לקוחות שלא קיימים.\n\n${EXAMPLE}`,
          image: null,
          faqs: [{ question: 'איך מעדכנים את העמוד הזה?', answer: 'בממשק הניהול: עמודים ← אודות. שומרים טיוטה, צופים בתצוגה מקדימה ומפרסמים.' }],
          showContactCta: true,
        },
      },
    ],
    // The home page, filled in and published (the starting content keeps it a draft).
    home: {
      title: 'דף הבית',
      data: {
        heroKicker: 'אתר לדוגמה',
        heroTitle: 'כאן הכותרת שאומרת מה העסק עושה עבור הלקוח',
        heroLead: `שתיים־שלוש שורות שמסבירות למי השירות מתאים ומה קורה אחרי שיוצרים קשר. ${EXAMPLE}`,
        primaryCta: { label: 'יצירת קשר', href: '/contact' },
        secondaryCta: { label: 'השירותים', href: '/services' },
        introTitle: 'הסבר קצר',
        introBody: `פסקה או שתיים בגובה העיניים: מה הלקוח צריך להבין מיד אחרי ראש הדף.\n\n${EXAMPLE}`,
        highlights: [
          { title: 'נקודה ראשונה', icon: 'check', body: 'תוצאה שהלקוח מקבל, לא תכונה.' },
          { title: 'נקודה שנייה', icon: 'clock', body: 'מה קורה בפועל בעבודה מולכם.' },
          { title: 'נקודה שלישית', icon: 'phone', body: 'איך יוצרים קשר ומה קורה אחר כך.' },
        ],
        showServices: true,
        servicesTitle: 'השירותים',
        showPosts: true,
        faqs: [
          { question: 'איך מחליפים את הטקסטים באתר?', answer: 'נכנסים לממשק הניהול בכתובת /admin, עורכים, שומרים טיוטה ומפרסמים.' },
          { question: 'מה קורה לפנייה שנשלחת מהאתר?', answer: 'היא נשמרת בתיבת הפניות בממשק הניהול, וכשמוגדר שירות מייל נשלחת גם התראה.' },
        ],
        testimonials: [],
        closingTitle: 'רוצים לשמוע עוד?',
        closingBody: 'השאירו פרטים ונחזור אליכם.',
      },
    },
  },
});
