/**
 * WHAT A PERSON STILL HAS TO CHECK — AS DATA.
 *
 * The automated suite cannot judge meaning: whether alt text describes the
 * image, whether a heading says what follows, whether a screen reader's
 * announcement makes sense. These are the WCAG 2.2 AA checks that remain,
 * written for whoever does the manual review, each with how to do it.
 *
 * `npm run a11y:review` shows the site-wide checks once and, for each page it
 * reviews, the page checks that apply to what that page contains (no table
 * check on a page without a table). docs/ACCESSIBILITY-TESTING.md describes
 * the same list in prose.
 */

/** What a page contains, as the review pack measured it. */
export interface PageFacts {
  images: number;
  links: number;
  genericLinks: number;
  fields: number;
  media: number;
  tables: number;
  triggers: number;
  documents: number;
  foreignText: number;
  newWindowLinks: number;
}

export interface ManualCheck {
  id: string;
  /** WCAG 2.2 success criteria. */
  criteria: string[];
  title: string;
  how: string;
  /** Page checks: shown only when this says the page has what the check is about. */
  appliesTo?: (facts: PageFacts) => boolean;
}

/** Done once for the site, on the key journeys. */
export const SITE_CHECKS: ManualCheck[] = [
  {
    id: 'keyboard-journey', criteria: ['2.1.1', '2.1.2', '2.4.3', '2.4.7', '2.4.11'],
    title: 'מסע שלם במקלדת בלבד',
    how: 'מדף הבית ועד שליחת טופס יצירת קשר, עם Tab, Shift+Tab, Enter, רווח, Escape והחצים, בלי עכבר. כל פעולה אפשרית, הסדר הגיוני, הפוקוס תמיד נראה ואף פעם לא מוסתר מתחת לכותרת הדביקה או לכפתור צף.',
  },
  {
    id: 'screen-reader-journey', criteria: ['1.3.1', '2.4.6', '4.1.2', '4.1.3'],
    title: 'אותו מסע בקורא מסך',
    how: 'לפחות שילוב אחד: NVDA עם Chrome או Firefox ב-Windows, VoiceOver עם Safari ב-Mac או ב-iPhone, TalkBack עם Chrome באנדרואיד. כותרת העמוד, רשימת הכותרות, האזורים, שמות הקישורים והכפתורים, הודעות השגיאה בטופס, התפריט הנייד, ומתגי סרגל הנגישות ("לחוץ"/"לא לחוץ").',
  },
  {
    id: 'browser-zoom', criteria: ['1.4.4', '1.4.10'],
    title: 'הגדלת דפדפן ל-200% ול-400%',
    how: 'Ctrl או Cmd ועוד "+". ב-400% על מסך ברוחב 1280 העמוד מתנהג כמו מסך של 320 פיקסלים: שום דבר לא נחתך, אין גלילה לרוחב (חוץ מטבלאות ומפות), התפריט עדיין נפתח.',
  },
  {
    id: 'toolbar-states', criteria: ['1.4.3', '1.4.12'],
    title: 'כל מצב של סרגל הנגישות, לבד וביחד',
    how: 'טקסט 200%, ניגודיות גבוהה, הדגשת קישורים, עצירת אנימציות, ריווח טקסט וגופן קריא. מחפשים טקסט חתוך, רכיבים שעולים זה על זה, אייקונים או תמונות שנעלמים.',
  },
  {
    id: 'contrast-over-images', criteria: ['1.4.3', '1.4.11'],
    title: 'ניגודיות במקומות שהכלי לא מודד',
    how: 'טקסט מעל תמונה, שיפוע או שכבה שקופה; גבולות של שדות וכפתורים; טבעת הפוקוס. מודדים בכלי כמו Colour Contrast Analyser: 4.5:1 לטקסט רגיל, 3:1 לטקסט גדול ולרכיבים.',
  },
  {
    id: 'orientation', criteria: ['1.3.4'],
    title: 'טלפון לאורך ולרוחב',
    how: 'האתר עובד בשני הכיוונים ולא נועל אחד מהם.',
  },
  {
    id: 'consistency', criteria: ['3.2.3', '3.2.4', '3.2.6'],
    title: 'עקביות בין עמודים',
    how: 'התפריטים באותו סדר בכל עמוד, רכיב שחוזר נקרא בכל מקום באותו שם, ודרכי יצירת הקשר באותו מקום.',
  },
  {
    id: 'motion', criteria: ['2.2.2', '2.3.1'],
    title: 'תנועה והבהובים',
    how: 'כל דבר שזז יותר מ-5 שניות (קרוסלה, וידאו רקע, אנימציה) ניתן לעצירה בפקד גלוי בתוך הרכיב; גלריה מתחלפת נעצרת גם כשהעכבר או הפוקוס עליה; אין הבהוב יותר משלוש פעמים בשנייה; "עצירת אנימציות" בסרגל ו"הפחתת תנועה" במכשיר עוצרים הכול, גם כשמפעילים אותם בלשונית אחרת של האתר או בזמן שהעמוד פתוח.',
  },
  {
    id: 'statement', criteria: [],
    title: 'הצהרת הנגישות נכונה',
    how: 'ב"הגדרות ← נגישות": מצב הבדיקה נשאר "טרם נבדק" אלא אם נעשתה בדיקה מול התקן; מסומנות רק הבדיקות שנעשו בפועל; מגבלות ידועות ודרך חלופית; איש קשר לנגישות; תאריך עדכון.',
  },
  {
    id: 'admin-basics', criteria: ['2.1.1', '3.3.8'],
    title: 'ממשק הניהול, ככל שמשתמשים בו',
    how: 'כניסה עם מנהל סיסמאות והדבקה (בלי חידות); הוספת שירות, עריכת כתבה ופרסום במקלדת בלבד; הודעות שמירה ושגיאה מוקראות.',
  },
];

/** Done on each reviewed page; shown only where the page has what the check is about. */
export const PAGE_CHECKS: ManualCheck[] = [
  {
    id: 'page-title', criteria: ['2.4.2'],
    title: 'כותרת העמוד',
    how: 'הכותרת בלשונית (למעלה בדוח) אומרת מה העמוד, ושונה מכותרות העמודים האחרים.',
  },
  {
    id: 'headings', criteria: ['1.3.1', '2.4.6'],
    title: 'מבנה הכותרות',
    how: 'קוראים רק את רשימת הכותרות שבדוח: היא נותנת תמונה נכונה של העמוד, וכל כותרת מתארת את מה שאחריה.',
  },
  {
    id: 'reading-order', criteria: ['1.3.2', '2.4.3'],
    title: 'סדר הקריאה וסדר הפוקוס',
    how: 'עץ הנגישות ומפת הפוקוס שבדוח הולכים באותו סדר שהעין קוראת את העמוד, מימין לשמאל ומלמעלה למטה.',
  },
  {
    id: 'alt-text', criteria: ['1.1.1'],
    title: 'טקסט חלופי',
    how: 'לכל תמונה בטבלה: הטקסט אומר מה התמונה מוסיפה לעמוד הזה (לא "תמונה של…"); תמונה קישוטית מסומנת ריקה; לוגו נקרא בשם העסק.',
    appliesTo: (facts) => facts.images > 0,
  },
  {
    id: 'link-purpose', criteria: ['2.4.4'],
    title: 'מטרת כל קישור',
    how: 'כל קישור מובן מהטקסט שלו ומההקשר הקרוב. קישורים מסומנים בדוח ("קראו עוד", אותו טקסט ליעדים שונים, חלון חדש בלי אזהרה) צריכים מבט.',
    appliesTo: (facts) => facts.links > 0,
  },
  {
    id: 'colour-only', criteria: ['1.3.3', '1.4.1'],
    title: 'לא רק צבע, צורה או מיקום',
    how: 'מידע והוראות לא נשענים רק על צבע ("השדות באדום"), צורה או מיקום ("הכפתור משמאל"). קישור בתוך טקסט מובחן גם בלי צבע.',
  },
  {
    id: 'language', criteria: ['3.1.2'],
    title: 'קטעים בשפה אחרת',
    how: 'קטעים באנגלית או בשפה אחרת שבדוח: קטע שלם (לא שם מותג) מסומן ב-lang, ומוצג בכיוון הנכון (dir) בתוך הטקסט העברי.',
    appliesTo: (facts) => facts.foreignText > 0,
  },
  {
    id: 'forms', criteria: ['1.3.5', '3.3.2', '3.3.3', '3.3.7'],
    title: 'טפסים',
    how: 'כל שדה עם תווית והוראה ברורה; שדות של פרטים אישיים עם autocomplete; הודעת שגיאה אומרת איך לתקן; לא מבקשים שוב מידע שכבר נמסר; אישור אחרי שליחה מוקרא.',
    appliesTo: (facts) => facts.fields > 0,
  },
  {
    id: 'dialogs', criteria: ['2.1.2', '2.4.3', '4.1.2'],
    title: 'תפריטים, חלונות ותוכן שנפתח',
    how: 'בקורא מסך: הפתיחה מוכרזת ("מורחב"), הפוקוס עובר לתוכן שנפתח, Escape סוגר והפוקוס חוזר לכפתור.',
    appliesTo: (facts) => facts.triggers > 0,
  },
  {
    id: 'media', criteria: ['1.2.1', '1.2.2', '1.2.3', '1.2.5', '1.4.2'],
    title: 'וידאו ושמע',
    how: 'כתוביות מדויקות לכל דיבור, תמליל לשמע, תיאור קולי למה שמוצג בלבד; אין צליל שמתנגן מעצמו; פקדי הנגן נגישים במקלדת.',
    appliesTo: (facts) => facts.media > 0,
  },
  {
    id: 'tables', criteria: ['1.3.1'],
    title: 'טבלאות',
    how: 'כותרות השורות והעמודות אמיתיות (th) ומובנות; קורא מסך מקריא כותרת עם כל תא; טבלה רחבה נגללת בתוך עצמה ולא מזיזה את העמוד.',
    appliesTo: (facts) => facts.tables > 0,
  },
  {
    id: 'documents', criteria: ['1.1.1', '1.3.1', '2.4.2'],
    title: 'מסמכים להורדה',
    how: 'כל PDF או מסמך שמקושר נגיש בעצמו (תגיות, טקסט אמיתי, סדר קריאה), או שהמידע שבו זמין גם בעמוד.',
    appliesTo: (facts) => facts.documents > 0,
  },
];

/** Words that make a link meaningless out of context, in Hebrew and English. */
export const GENERIC_LINK_TEXT = [
  'לחצו כאן', 'לחץ כאן', 'לחצי כאן', 'כאן', 'קראו עוד', 'קרא עוד', 'קראי עוד', 'עוד', 'למידע נוסף', 'לפרטים', 'לפרטים נוספים', 'המשך', 'קישור',
  'click here', 'here', 'read more', 'more', 'learn more', 'link', 'details',
];
