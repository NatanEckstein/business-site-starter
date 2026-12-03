/**
 * TEST FIXTURE: THE REFERENCE SITE, not the site this repository builds.
 *
 * The engine's tests (the `engine` project in vitest.config.ts) read this
 * file as `@site/settings`. It is a frozen copy of the template's example
 * `src/site/settings.ts`, so the engine's guarantees stay tested against a model
 * that does not move when a site renames, removes or changes its own content
 * types, routes, settings or forms. To build or change a site, edit
 * `src/site/`, never this. Change this only together with the engine tests
 * that rely on it. The comments below are the example's own.
 */
import type { Field } from '@core/content/fields';

/**
 * SITE SETTINGS — everything about *this* business.
 *
 * These are the values a non-technical owner is expected to maintain, so every
 * field carries help text written for them. Defaults below make a fresh clone
 * render correctly before anyone has logged in; the database stores only what
 * was actually changed.
 *
 * When building a site for a client: change the DEFAULTS here to that client's
 * real details. Do not add secrets — those belong in environment variables.
 */

export interface SiteSettings {
  business: {
    name: string;
    legalName: string;
    tagline: string;
    shortDescription: string;
    schemaType: string;
    areaServed: string;
    logoUrl: string;
    foundedYear: string;
    registrationNumber: string;
  };
  contact: {
    phone: string;
    phoneDisplay: string;
    whatsapp: string;
    whatsappMessage: string;
    email: string;
    notificationEmail: string;
    street: string;
    city: string;
    postalCode: string;
    countryCode: string;
    hours: string;
    mapUrl: string;
    showFloatingWhatsapp: boolean;
  };
  social: { facebook: string; instagram: string; linkedin: string; youtube: string; tiktok: string };
  seo: {
    defaultTitle: string;
    titleTemplate: string;
    defaultDescription: string;
    defaultShareImageUrl: string;
    noindexSite: boolean;
    googleVerification: string;
  };
  staticSeo: {
    servicesTitle: string; servicesDescription: string; servicesCanonical: string; servicesNoindex: boolean;
    blogTitle: string; blogDescription: string; blogCanonical: string; blogNoindex: boolean;
  };
  locale: { language: string; ogLocale: string; direction: 'rtl' | 'ltr' };
  branding: { brandColor: string; faviconUrl: string };
  navigation: {
    header: Array<{ label: string; href: string }>;
    footer: Array<{ label: string; href: string }>;
    ctaLabel: string;
    ctaHref: string;
  };
  legal: { accessibilityContact: string; privacyEmail: string };
  accessibility: {
    toolbar: boolean;
    toolbarPosition: 'auto' | 'right' | 'left';
    conformance: 'not-assessed' | 'partial' | 'full';
    checks: string[];
    lastReviewed: string;
    reviewedBy: string;
    limitations: string;
    physicalAccess: string;
    statementUpdated: string;
    coordinatorName: string;
    coordinatorPhone: string;
    coordinatorEmail: string;
  };
  privacy: { submissionRetentionDays: number };
}

export interface SettingsGroup {
  key: keyof SiteSettings;
  label: string;
  description: string;
  icon: string;
  fields: Field[];
  /** Owner-facing order. Groups without an order remain in advanced settings. */
  setupOrder?: number;
  /** At least one field in each set must be populated to complete this step. */
  setupAnyOf?: string[][];
}

/**
 * Defaults. A fresh clone shows neutral placeholders rather than another
 * client's details — there is no business identity baked into this repository.
 */
export const siteSettingsDefaults: SiteSettings = {
  business: {
    name: 'שם העסק',
    legalName: '',
    tagline: '',
    shortDescription: '',
    schemaType: 'LocalBusiness',
    areaServed: '',
    logoUrl: '',
    foundedYear: '',
    registrationNumber: '',
  },
  contact: {
    phone: '',
    phoneDisplay: '',
    whatsapp: '',
    whatsappMessage: 'שלום, הגעתי מהאתר ואשמח לקבל פרטים.',
    email: '',
    notificationEmail: '',
    street: '',
    city: '',
    postalCode: '',
    countryCode: 'IL',
    hours: '',
    mapUrl: '',
    showFloatingWhatsapp: true,
  },
  social: { facebook: '', instagram: '', linkedin: '', youtube: '', tiktok: '' },
  seo: {
    defaultTitle: '',
    titleTemplate: '%s · {site}',
    defaultDescription: '',
    defaultShareImageUrl: '',
    // A new site starts hidden from search engines. The dashboard's launch
    // list (`@core/content/readiness`) turns this off once the site is ready.
    noindexSite: true,
    googleVerification: '',
  },
  staticSeo: {
    servicesTitle: 'השירותים שלנו',
    servicesDescription: 'סקירה של השירותים שאנחנו מציעים, למי הם מתאימים ומה כולל כל אחד מהם.',
    servicesCanonical: '', servicesNoindex: false,
    blogTitle: 'בלוג',
    blogDescription: 'מדריכים, עדכונים ותשובות לשאלות שחוזרות.',
    blogCanonical: '', blogNoindex: false,
  },
  locale: { language: 'he-IL', ogLocale: 'he_IL', direction: 'rtl' },
  branding: { brandColor: '', faviconUrl: '' },
  navigation: { header: [], footer: [], ctaLabel: '', ctaHref: '/contact' },
  legal: { accessibilityContact: '', privacyEmail: '' },
  // The toolbar is on for every new site. Nothing in the statement claims a
  // check that nobody has made: the status starts at "not assessed".
  accessibility: {
    toolbar: true,
    toolbarPosition: 'auto',
    conformance: 'not-assessed',
    checks: [],
    lastReviewed: '',
    reviewedBy: '',
    limitations: '',
    physicalAccess: '',
    statementUpdated: '',
    coordinatorName: '',
    coordinatorPhone: '',
    coordinatorEmail: '',
  },
  privacy: { submissionRetentionDays: 730 },
};

export const settingsGroups: SettingsGroup[] = [
  {
    key: 'business',
    label: 'פרטי העסק',
    description: 'השם, מה העסק עושה והלוגו. הפרטים האלה מופיעים בכותרת האתר, בתחתית, בשיתופים וב-Google.',
    icon: 'building',
    setupOrder: 1,
    fields: [
      { kind: 'text', name: 'name', label: 'שם העסק', required: true, setup: 'required', setupMissingValues: ['שם העסק', 'עסק לדוגמה'], width: 'half',
        help: 'השם שהלקוחות מכירים. מופיע בכותרת האתר, בכרטיס העסק בגוגל ובכל שיתוף.' },
      { kind: 'text', name: 'legalName', label: 'שם משפטי מלא', width: 'half',
        help: 'רק אם הוא שונה מהשם המסחרי. מופיע בתקנון ובמסמכים משפטיים. אפשר להשאיר ריק.' },
      { kind: 'text', name: 'tagline', label: 'משפט מגדיר', setup: 'recommended', width: 'full', maxLength: 90,
        help: 'שורה אחת שמסבירה מה העסק עושה ולמי. לא סיסמה שיווקית – משפט שאדם היה אומר בשיחה.',
        placeholder: 'למשל: שיפוצי דירות בירושלים, מהתכנון ועד המסירה' },
      { kind: 'textarea', name: 'shortDescription', label: 'תיאור קצר', setup: 'recommended', rows: 3, maxLength: 320,
        help: 'שתיים־שלוש שורות על העסק. משמש כברירת מחדל לתיאור בגוגל ובשיתופים.' },
      { kind: 'select', name: 'schemaType', label: 'סוג העסק לגוגל', width: 'half',
        help: 'עוזר לגוגל להבין איזה סוג עסק זה. אם אינך בטוח, השאר "עסק מקומי".',
        options: [
          { value: 'LocalBusiness', label: 'עסק מקומי' },
          { value: 'ProfessionalService', label: 'שירות מקצועי' },
          { value: 'HomeAndConstructionBusiness', label: 'בנייה ושיפוצים' },
          { value: 'HealthAndBeautyBusiness', label: 'בריאות ויופי' },
          { value: 'FoodEstablishment', label: 'מזון ומסעדנות' },
          { value: 'Store', label: 'חנות' },
          { value: 'Organization', label: 'ארגון / חברה' },
        ] },
      { kind: 'text', name: 'areaServed', label: 'אזור שירות', width: 'half',
        help: 'היכן העסק פועל. למשל "ירושלים והסביבה" או "כל הארץ".' },
      { kind: 'media', name: 'logoUrl', label: 'לוגו', setup: 'recommended', sizeHint: 'רצוי SVG או PNG שקוף, בגובה 80 פיקסלים לפחות.',
        help: 'מופיע בכותרת האתר ובתחתית. בלי לוגו יוצג שם העסק כטקסט.' },
      { kind: 'text', name: 'foundedYear', label: 'שנת הקמה', width: 'third',
        help: 'אופציונלי. משמש במשפטים כמו "פועלים משנת ...".' },
      { kind: 'text', name: 'registrationNumber', label: 'ח.פ. / עוסק מורשה', width: 'third',
        help: 'מופיע בתקנון ובחשבוניות. אם אינך רוצה להציג אותו באתר, השאר ריק.' },
    ],
  },
  {
    key: 'contact',
    label: 'יצירת קשר',
    description: 'הדרכים שבהן לקוח יכול להגיע אליך. כל שדה שממלאים כאן מופיע אוטומטית בכל מקום רלוונטי באתר.',
    icon: 'phone',
    setupOrder: 3,
    setupAnyOf: [['phone', 'email', 'whatsapp']],
    fields: [
      { kind: 'phone', name: 'phone', label: 'טלפון (לחיוג)', setup: 'recommended', width: 'half', ltr: true,
        help: 'בפורמט בינלאומי, למשל ‎+972501234567. זה המספר שאליו הלקוח יתקשר בלחיצה.' },
      { kind: 'text', name: 'phoneDisplay', label: 'טלפון (לתצוגה)', width: 'half', ltr: true,
        help: 'איך המספר ייראה על המסך, למשל 050-123-4567. אם ריק, יוצג המספר לחיוג.' },
      { kind: 'phone', name: 'whatsapp', label: 'וואטסאפ', setup: 'recommended', width: 'half', ltr: true,
        help: 'בפורמט בינלאומי. אם ריק, כפתור הוואטסאפ לא יוצג בכלל.' },
      { kind: 'text', name: 'whatsappMessage', label: 'הודעת פתיחה בוואטסאפ', width: 'half',
        help: 'הטקסט שכבר יהיה מוכן בשיחה כשהלקוח לוחץ. חוסך לו את ההתלבטות מה לכתוב.' },
      { kind: 'email', name: 'email', label: 'מייל ציבורי', setup: 'recommended', width: 'half', ltr: true,
        help: 'הכתובת שמוצגת באתר.' },
      { kind: 'email', name: 'notificationEmail', label: 'מייל לקבלת פניות', setup: 'recommended', width: 'half', ltr: true,
        help: 'לשם יישלחו התראות על פניות חדשות. אם ריק, יישלח למייל הציבורי. הפניות נשמרות בממשק בכל מקרה.' },
      { kind: 'text', name: 'street', label: 'רחוב ומספר', width: 'half', section: 'כתובת',
        help: 'רק אם יש מקום שלקוחות מגיעים אליו.' },
      { kind: 'text', name: 'city', label: 'עיר', width: 'third', section: 'כתובת' },
      { kind: 'text', name: 'postalCode', label: 'מיקוד', width: 'third', section: 'כתובת' },
      { kind: 'text', name: 'hours', label: 'שעות פעילות', width: 'full', section: 'כתובת',
        help: 'למשל: א׳–ה׳ 09:00–18:00, ו׳ 09:00–13:00.' },
      { kind: 'url', name: 'mapUrl', label: 'כתובת המקום במפה (URL)', width: 'full', section: 'כתובת', ltr: true,
        help: 'פתח את המקום ב-Google Maps ובחר שיתוף > העתקת קישור. אם ריק, לא יוצג כפתור ניווט.' },
      { kind: 'boolean', name: 'showFloatingWhatsapp', label: 'כפתור וואטסאפ צף', section: 'וואטסאפ',
        onLabel: 'מוצג', offLabel: 'מוסתר',
        help: 'מציג למבקר כפתור וואטסאפ קבוע בפינת המסך. אם מספר הוואטסאפ ריק, הכפתור לא יוצג גם כשהאפשרות פעילה.' },
      { kind: 'text', name: 'countryCode', label: 'קוד מדינה', width: 'third', section: 'כתובת', hidden: true },
    ],
  },
  {
    key: 'navigation',
    label: 'תפריטים',
    description: 'מה מופיע בתפריט העליון ובתחתית האתר, ובאיזה סדר.',
    icon: 'menu',
    setupOrder: 5,
    fields: [
      { kind: 'list', name: 'header', label: 'תפריט עליון', addLabel: 'הוספת פריט', itemLabelField: 'label', maxItems: 8,
        help: 'עד 6–7 פריטים. יותר מזה והמבקר מתקשה לבחור. הסדר כאן הוא הסדר באתר.',
        of: [
          { kind: 'text', name: 'label', label: 'טקסט', required: true, width: 'half' },
          { kind: 'destination', name: 'href', label: 'לאן הקישור מוביל', required: true, width: 'half' },
        ] },
      { kind: 'list', name: 'footer', label: 'תפריט תחתון', addLabel: 'הוספת פריט', itemLabelField: 'label', maxItems: 12,
        help: 'מקום טוב לדפים משפטיים, נגישות ועמודים משניים.',
        of: [
          { kind: 'text', name: 'label', label: 'טקסט', required: true, width: 'half' },
          { kind: 'destination', name: 'href', label: 'לאן הקישור מוביל', required: true, width: 'half' },
        ] },
      { kind: 'text', name: 'ctaLabel', label: 'כפתור ראשי בתפריט', width: 'half',
        help: 'הפעולה שאתה הכי רוצה שהמבקר יעשה. למשל "קביעת פגישה". ריק = בלי כפתור.' },
      { kind: 'destination', name: 'ctaHref', label: 'לאן הכפתור מוביל', width: 'half', help: 'בחר דף קיים לפי שמו. כתובת חיצונית או קישור למקטע זמינים באפשרות המותאמת.' },
    ],
  },
  {
    key: 'seo',
    label: 'הופעה בגוגל',
    description: 'ברירות המחדל שיחולו על כל דף שלא הגדרת לו SEO משלו.',
    icon: 'search',
    setupOrder: 4,
    fields: [
      { kind: 'text', name: 'defaultTitle', label: 'כותרת ברירת מחדל', setup: 'required', maxLength: 70, recommendedLength: { min: 30, max: 60 },
        help: 'הכותרת שתופיע בגוגל בדפים שאין להם כותרת משלהם. כדאי שתכלול מה העסק עושה ואיפה.' },
      { kind: 'select', name: 'titleTemplate', label: 'מבנה הכותרת בגוגל (Title template)', width: 'half',
        help: 'בחר כיצד לחבר את שם הדף לשם העסק. המערכת מחליפה את הסימנים באופן אוטומטי; אין צורך לכתוב קוד.',
        options: [
          { value: '%s · {site}', label: 'שם הדף · שם העסק' },
          { value: '%s | {site}', label: 'שם הדף | שם העסק' },
          { value: '{site} · %s', label: 'שם העסק · שם הדף' },
          { value: '%s', label: 'שם הדף בלבד' },
        ] },
      { kind: 'textarea', name: 'defaultDescription', label: 'תיאור ברירת מחדל', setup: 'required', rows: 3, maxLength: 200, recommendedLength: { min: 70, max: 155 },
        help: 'שתי השורות שמופיעות מתחת לכותרת בתוצאות החיפוש, כשלדף אין תיאור משלו.' },
      { kind: 'media', name: 'defaultShareImageUrl', label: 'תמונת שיתוף ברירת מחדל', setup: 'recommended', sizeHint: '1200×630 פיקסלים.',
        help: 'התמונה שתופיע כשמשתפים קישור לאתר בוואטסאפ או ברשתות. בלעדיה השיתוף נראה ריק.' },
      { kind: 'boolean', name: 'noindexSite', label: 'להסתיר את כל האתר מגוגל', onLabel: 'מוסתר', offLabel: 'גלוי',
        help: 'אתר חדש מתחיל מוסתר. כשהאתר מוכן משיקים אותו מלוח הבקרה ("מוכנות להשקה"), או מכבים כאן – רק אחרי שכל הפריטים החיוניים מולאו. כל עוד זה דלוק האתר לא יופיע בחיפוש כלל.' },
      { kind: 'text', name: 'googleVerification', label: 'קוד אימות Google Search Console', ltr: true, width: 'half',
        help: 'הקוד מתוך תג האימות של Search Console. אופציונלי.' },
    ],
  },
  {
    key: 'staticSeo',
    label: 'דפי רשימות בגוגל',
    description: 'הופעה בחיפוש של דפים שאין להם עורך תוכן משלהם: רשימת השירותים והבלוג.',
    icon: 'search',
    fields: [
      { kind: 'text', name: 'servicesTitle', label: 'כותרת דף השירותים בגוגל', section: 'רשימת השירותים', recommendedLength: { min: 30, max: 60 },
        help: 'אם ריק, יוצג "השירותים שלנו".' },
      { kind: 'textarea', name: 'servicesDescription', label: 'תיאור דף השירותים', section: 'רשימת השירותים', rows: 2, recommendedLength: { min: 70, max: 155 },
        help: 'הטקסט שמתחת לכותרת בתוצאת החיפוש. ריק = תיאור ברירת המחדל של האתר.' },
      { kind: 'destination', name: 'servicesCanonical', label: 'כתובת מקורית לגוגל (Canonical URL)', section: 'רשימת השירותים',
        help: 'ברוב המקרים משאירים ריק. מלא רק אם אותו תוכן מופיע גם בכתובת אחרת.' },
      { kind: 'boolean', name: 'servicesNoindex', label: 'להסתיר את דף השירותים מגוגל', section: 'רשימת השירותים', onLabel: 'מוסתר', offLabel: 'גלוי' },

      { kind: 'text', name: 'blogTitle', label: 'כותרת הבלוג בגוגל', section: 'רשימת הבלוג', recommendedLength: { min: 20, max: 60 } },
      { kind: 'textarea', name: 'blogDescription', label: 'תיאור הבלוג', section: 'רשימת הבלוג', rows: 2, recommendedLength: { min: 70, max: 155 } },
      { kind: 'destination', name: 'blogCanonical', label: 'כתובת מקורית לגוגל (Canonical URL)', section: 'רשימת הבלוג',
        help: 'ברוב המקרים משאירים ריק.' },
      { kind: 'boolean', name: 'blogNoindex', label: 'להסתיר את רשימת הבלוג מגוגל', section: 'רשימת הבלוג', onLabel: 'מוסתר', offLabel: 'גלוי' },
    ],
  },
  {
    key: 'branding',
    label: 'מראה האתר',
    description: 'התאמות צבע קלות. שינויים עמוקים בעיצוב נעשים בקוד, בשכבת ה-site.',
    icon: 'palette',
    setupOrder: 2,
    fields: [
      { kind: 'color', name: 'brandColor', label: 'צבע ראשי', setup: 'recommended', width: 'half',
        help: 'הצבע של הכפתורים והקישורים. השאר ריק כדי להשתמש בצבע שנקבע בעיצוב האתר. צבע בהיר מדי לטקסט לבן יוכהה מעט באתר, כדי שהכיתוב על הכפתורים יישאר קריא.' },
      { kind: 'media', name: 'faviconUrl', label: 'סמל האתר בדפדפן (Favicon)', setup: 'recommended', width: 'half',
        accept: ['image/'], sizeHint: 'תמונה ריבועית, רצוי SVG או PNG בגודל 512×512.',
        help: 'הסמל הקטן שמופיע בלשונית הדפדפן ובשמירת האתר במסך הבית. אם ריק, הדפדפן יציג סמל כללי משלו – לאתר עסקי מומלץ להעלות סמל.' },
    ],
  },
  {
    key: 'social',
    label: 'רשתות חברתיות',
    description: 'קישורים לפרופילים של העסק. שדה ריק פשוט לא יוצג.',
    icon: 'share',
    fields: [
      { kind: 'url', name: 'facebook', label: 'פייסבוק', width: 'half', ltr: true, help: 'כתובת מלאה (URL) של דף העסק. ריק = הקישור לא יוצג.' },
      { kind: 'url', name: 'instagram', label: 'אינסטגרם', width: 'half', ltr: true, help: 'כתובת מלאה (URL) של פרופיל העסק. ריק = הקישור לא יוצג.' },
      { kind: 'url', name: 'linkedin', label: 'לינקדאין', width: 'half', ltr: true, help: 'כתובת מלאה (URL) של דף החברה או הפרופיל. ריק = הקישור לא יוצג.' },
      { kind: 'url', name: 'youtube', label: 'יוטיוב', width: 'half', ltr: true, help: 'כתובת מלאה (URL) של הערוץ. ריק = הקישור לא יוצג.' },
      { kind: 'url', name: 'tiktok', label: 'טיקטוק', width: 'half', ltr: true, help: 'כתובת מלאה (URL) של הפרופיל. ריק = הקישור לא יוצג.' },
    ],
  },
  {
    key: 'accessibility',
    label: 'נגישות',
    description:
      'סרגל ההתאמות שמוצג לגולשים, והפרטים שמופיעים בהצהרת הנגישות (‎/accessibility). ' +
      'הסרגל עוזר לגולשים להתאים את התצוגה, אבל הוא לא מחליף אתר שנבנה ונבדק כנגיש.',
    icon: 'accessibility',
    fields: [
      { kind: 'boolean', name: 'toolbar', label: 'סרגל נגישות לגולשים', section: 'סרגל ההתאמות',
        onLabel: 'מוצג', offLabel: 'מוסתר',
        help: 'כפתור קטן בפינת המסך שפותח התאמות: הגדלת טקסט, ניגודיות גבוהה, הדגשת קישורים, עצירת אנימציות, ריווח וגופן קריא. הבחירות נשמרות בדפדפן של הגולש בלבד.' },
      { kind: 'select', name: 'toolbarPosition', label: 'מיקום הכפתור', section: 'סרגל ההתאמות', width: 'half', inline: true,
        showWhen: { field: 'toolbar', equals: [true] },
        help: 'באוטומטי הכפתור יושב בפינה שמול כפתור הוואטסאפ. כפתורים צפים באותה פינה מסתדרים זה מעל זה ואף פעם לא מסתירים זה את זה.',
        options: [
          { value: 'auto', label: 'אוטומטי' },
          { value: 'right', label: 'ימין' },
          { value: 'left', label: 'שמאל' },
        ] },

      { kind: 'select', name: 'conformance', label: 'מצב הבדיקה של האתר', section: 'הצהרת הנגישות',
        help: 'מופיע בהצהרה כפי שבחרת. בחר "נבדק ונמצא תואם" רק אם בדיקה אמיתית מול התקן אכן נעשתה. הצהרה לא נכונה חמורה יותר מהצהרה צנועה.',
        options: [
          { value: 'not-assessed', label: 'טרם נבדק', help: 'האתר נבנה עם נגישות מובנית, אבל עוד לא נבדק מול התקן.' },
          { value: 'partial', label: 'נבדק, עם פערים ידועים', help: 'בדיקה נעשתה ונמצאו פערים. פרט אותם ב"מגבלות ידועות".' },
          { value: 'full', label: 'נבדק ונמצא תואם', help: 'בדיקה מלאה מול התקן הישראלי (ת״י 5568) ברמה AA נעשתה והאתר עמד בה.' },
        ] },
      { kind: 'multiselect', name: 'checks', label: 'מה נבדק בפועל', section: 'הצהרת הנגישות',
        help: 'סמן רק בדיקות שבוצעו באמת. הן יוצגו בהצהרה תחת "מה נבדק". אם לא בוצעה אף בדיקה, השאר ריק.',
        options: [
          { value: 'keyboard', label: 'ניווט מלא במקלדת בכל העמודים' },
          { value: 'screen-reader', label: 'מעבר בעמודים המרכזיים עם קורא מסך' },
          { value: 'contrast', label: 'מדידת ניגודיות צבעים' },
          { value: 'zoom', label: 'הגדלת התצוגה עד 200% ותצוגה בטלפון' },
          { value: 'forms', label: 'טפסים: תוויות, הודעות שגיאה ושליחה' },
          { value: 'media', label: 'טקסט חלופי לתמונות וכתוביות לסרטונים' },
          { value: 'automated', label: 'בדיקה אוטומטית בכלי axe' },
        ] },
      { kind: 'date', name: 'lastReviewed', label: 'מועד הבדיקה האחרונה', section: 'הצהרת הנגישות', width: 'half',
        help: 'מתי האתר נבדק לאחרונה. ריק = לא יוצג.' },
      { kind: 'text', name: 'reviewedBy', label: 'מי ביצע את הבדיקה', section: 'הצהרת הנגישות', width: 'half',
        help: 'אופציונלי. למשל שם יועץ הנגישות או החברה שבדקה.' },
      { kind: 'textarea', name: 'limitations', label: 'מגבלות ידועות', section: 'הצהרת הנגישות', rows: 4,
        help: 'חלקים באתר שעדיין אינם נגישים במלואם, ומה הדרך החלופית לקבל את המידע. למשל: "קובצי PDF ישנים אינם נגישים; אפשר לקבל אותם בפורמט נגיש בפנייה אלינו". ריק = הסעיף לא יוצג.' },
      { kind: 'textarea', name: 'physicalAccess', label: 'הסדרי נגישות במקום העסק', section: 'הצהרת הנגישות', rows: 3,
        help: 'רק אם לקוחות מגיעים פיזית: חניית נכים, כניסה ללא מדרגות, שירותים נגישים וכדומה. ריק = הסעיף לא יוצג.' },
      { kind: 'date', name: 'statementUpdated', label: 'תאריך עדכון ההצהרה', section: 'הצהרת הנגישות', width: 'half',
        help: 'מתי עודכנה ההצהרה בפעם האחרונה. ריק = יוצג מועד הפרסום האחרון של עמוד ההצהרה.' },

      { kind: 'text', name: 'coordinatorName', label: 'שם האחראי/ת על הנגישות', section: 'פניות בנושא נגישות', width: 'third',
        help: 'מי שמטפל בפניות נגישות. אם השדות כאן ריקים, ההצהרה תפנה לטלפון ולמייל של העסק.' },
      { kind: 'phone', name: 'coordinatorPhone', label: 'טלפון לפניות נגישות', section: 'פניות בנושא נגישות', width: 'third', ltr: true },
      { kind: 'email', name: 'coordinatorEmail', label: 'מייל לפניות נגישות', section: 'פניות בנושא נגישות', width: 'third', ltr: true },
    ],
  },
  {
    key: 'legal',
    label: 'משפטי ופרטיות',
    description: 'פרטים שמופיעים בדפי המדיניות.',
    icon: 'shield',
    fields: [
      // Superseded by the accessibility group's contact fields. Kept, hidden, so
      // a value an owner already entered still reaches the statement page.
      { kind: 'text', name: 'accessibilityContact', label: 'איש קשר לנגישות (ישן)', hidden: true,
        help: 'הוחלף בשדות "פניות בנושא נגישות" בקבוצת ההגדרות נגישות.' },
      { kind: 'email', name: 'privacyEmail', label: 'מייל לפניות פרטיות', ltr: true,
        help: 'לשם יפנו מי שמבקש לעיין במידע שנשמר עליו או למחוק אותו.' },
    ],
  },
  {
    key: 'privacy',
    label: 'שמירת מידע',
    description: 'כמה זמן המערכת שומרת נתונים לפני מחיקה אוטומטית.',
    icon: 'clock',
    fields: [
      { kind: 'number', name: 'submissionRetentionDays', label: 'שמירת פניות (ימים)', integer: true, min: 30, max: 3650, width: 'half',
        help: 'פניות שנמחקו, ופניות שסומנו כספאם, נמחקות סופית אחרי התקופה הזו – יחד עם ההערות עליהן. ברירת מחדל: שנתיים.' },
    ],
  },
  {
    key: 'locale',
    label: 'שפה וכיוון',
    description: 'ברירת המחדל היא עברית מימין לשמאל.',
    icon: 'globe',
    fields: [
      { kind: 'select', name: 'language', label: 'שפת האתר (Language code)', width: 'half',
        help: 'הבחירה מודיעה לדפדפן ולקוראי מסך באיזו שפה כתוב האתר.',
        options: [
          { value: 'he-IL', label: 'עברית – ישראל (he-IL)' },
          { value: 'en-US', label: 'English – United States (en-US)' },
          { value: 'ar-IL', label: 'العربية – إسرائيل (ar-IL)' },
        ] },
      { kind: 'select', name: 'ogLocale', label: 'שפה בשיתוף קישורים (Open Graph locale)', width: 'half',
        help: 'משמש רשתות חברתיות ווואטסאפ. בדרך כלל בוחרים אותה שפה כמו האתר.',
        options: [
          { value: 'he_IL', label: 'עברית – ישראל (he_IL)' },
          { value: 'en_US', label: 'English – United States (en_US)' },
          { value: 'ar_IL', label: 'العربية – إسرائيل (ar_IL)' },
        ] },
      { kind: 'select', name: 'direction', label: 'כיוון כתיבה', width: 'third', inline: true,
        options: [{ value: 'rtl', label: 'ימין לשמאל' }, { value: 'ltr', label: 'שמאל לימין' }] },
    ],
  },
];

settingsGroups.sort((a, b) => (a.setupOrder ?? 100) - (b.setupOrder ?? 100));
