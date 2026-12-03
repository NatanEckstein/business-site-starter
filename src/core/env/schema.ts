import { z } from 'zod';
import { EMAIL_ADDRESS } from '../integrations/email-recipients';

/**
 * ENVIRONMENT CONTRACT
 *
 * The environment holds **secrets and deployment wiring only**. Everything a
 * business owner would reasonably want to change — business name, contact
 * details, SEO defaults, social links — lives in Site Settings
 * and is edited in the admin. Never add a business value here.
 *
 * Each variable declares how important it is, what it is for and how to obtain
 * it, so the admin "System" screen and `npm run env:check` can explain a
 * misconfiguration in plain Hebrew instead of crashing with a stack trace.
 */

export type EnvImportance =
  /** The app cannot start without it, in any environment. */
  | 'required'
  /** Required once APP_ENV=production; optional locally. */
  | 'production'
  /** Enables a feature. Absence disables the feature, cleanly. */
  | 'optional';

export interface EnvVarMeta {
  name: string;
  /** Hebrew label shown in the admin. */
  label: string;
  importance: EnvImportance;
  /** Hebrew explanation: what it does and where to get it. */
  help: string;
  /** True when the value must never be printed, logged or fingerprinted openly. */
  secret: boolean;
  /**
   * True when echoing the value back to an authenticated admin tells them
   * something useful and costs nothing — a mode switch, a count, a public
   * origin. Everything else reports presence and length only, plus a
   * fingerprint when it is not a secret: a connection string, a bucket name or
   * an endpoint is not a secret, but it is infrastructure detail that a
   * `system:read` token has no need for.
   */
  echo?: boolean;
  /** Feature this variable belongs to; used to group the System screen. */
  group: 'core' | 'database' | 'auth' | 'storage' | 'email' | 'jobs';
}

export const ENV_VARS: EnvVarMeta[] = [
  { name: 'APP_ENV', label: 'סביבת הרצה', importance: 'required', secret: false, echo: true, group: 'core',
    help: 'development | preview | production. קובע את מדיניות האבטחה: בפרודקשן נחסמות כניסות פיתוח, נדרשים סודות אמיתיים ואחסון קבצים אמיתי.' },
  { name: 'SITE_URL', label: 'כתובת האתר', importance: 'production', secret: false, echo: true, group: 'core',
    help: 'הכתובת הקנונית המלאה של האתר, למשל https://example.co.il. משמשת ל-canonical, sitemap, קישורי שיתוף וחזרה מהתחברות Google. ב-Vercel אפשר להשאיר ריק: ב-Production נלקחת כתובת ה-Production של הפרויקט, וב-Preview הכתובת הקבועה של הענף. עם דומיין מותאם, ומחוץ ל-Vercel, יש להגדיר.' },
  { name: 'SESSION_SECRET', label: 'מפתח חתימת הפעלות', importance: 'required', secret: true, group: 'core',
    help: 'מחרוזת אקראית באורך 32 תווים ומעלה. חותמת עוגיות ניהול וטוקני CSRF. יצירה: 40 תווים אקראיים (אותיות וספרות) ממחולל סיסמאות, או openssl rand -hex 32' },

  { name: 'CONTENT_DB_URL', label: 'מסד תוכן', importance: 'required', secret: false, group: 'database',
    help: 'כתובת libSQL/Turso של מסד התוכן: התוכן שפורסם, שהאתר מציג. מקומית: file:./.data/public.db' },
  { name: 'CONTENT_DB_READ_TOKEN', label: 'טוקן קריאה למסד התוכן', importance: 'production', secret: true, group: 'database',
    help: 'טוקן לקריאה בלבד. האתר הציבורי משתמש רק בו, כך שדליפה שלו אינה מאפשרת כתיבה.' },
  { name: 'CONTENT_DB_WRITE_TOKEN', label: 'טוקן כתיבה למסד התוכן', importance: 'production', secret: true, group: 'database',
    help: 'טוקן כתיבה. בשימוש רק בפעולת פרסום מתוך הניהול.' },
  { name: 'ADMIN_DB_URL', label: 'מסד ניהול', importance: 'required', secret: false, group: 'database',
    help: 'מסד נפרד לפניות, טיוטות, הפעלות, יומן פעולות ומדיה. לעולם לא נחשף לאתר הציבורי. מקומית: file:./.data/admin.db' },
  { name: 'ADMIN_DB_AUTH_TOKEN', label: 'טוקן גישה למסד הניהול', importance: 'production', secret: true, group: 'database' ,
    help: 'טוקן גישה למסד הניהול. חייב להיות שונה משני הטוקנים של מסד התוכן.' },

  { name: 'ADMIN_EMAILS', label: 'כתובות מנהלים', importance: 'production', secret: false, group: 'auth',
    help: 'רשימת כתובות מייל מופרדות בפסיק שמורשות להיכנס לניהול. כל כתובת אחרת נדחית גם אם ההתחברות ל-Google הצליחה.' },
  { name: 'GOOGLE_CLIENT_ID', label: 'Google OAuth · מזהה', importance: 'production', secret: false, group: 'auth',
    help: 'מזהה לקוח מ-Google Cloud Console. דרוש להתחברות לניהול בפרודקשן.' },
  { name: 'GOOGLE_CLIENT_SECRET', label: 'Google OAuth · סוד', importance: 'production', secret: true, group: 'auth',
    help: 'סוד הלקוח מ-Google Cloud Console. חייב להישאר בשרת בלבד.' },
  { name: 'GOOGLE_REDIRECT_URI', label: 'Google OAuth · כתובת חזרה', importance: 'optional', secret: false, echo: true, group: 'auth',
    help: 'ברירת מחדל: SITE_URL + /api/auth/google/callback. הגדר ידנית רק אם הדומיין שונה.' },
  { name: 'ADMIN_PASSWORD_HASH', label: 'סיסמת פיתוח (hash)', importance: 'optional', secret: true, group: 'auth',
    help: 'כניסה עם סיסמה לפיתוח/preview בלבד. נחסמת אוטומטית בפרודקשן. יצירה: npm run hash:password' },

  { name: 'S3_ENDPOINT', label: 'אחסון · endpoint', importance: 'production', secret: false, group: 'storage',
    help: 'כתובת שירות תואם S3 (Cloudflare R2, Backblaze B2, AWS S3). ללא אחסון אמיתי לא ניתן להעלות קבצים בפרודקשן.' },
  { name: 'S3_REGION', label: 'אחסון · אזור', importance: 'optional', secret: false, echo: true, group: 'storage', help: "ברירת מחדל: auto (מתאים ל-R2)." },
  { name: 'S3_ACCESS_KEY_ID', label: 'אחסון · מפתח גישה', importance: 'production', secret: true, group: 'storage', help: 'מזהה מפתח הגישה לאחסון.' },
  { name: 'S3_SECRET_ACCESS_KEY', label: 'אחסון · סוד', importance: 'production', secret: true, group: 'storage', help: 'הסוד של מפתח הגישה.' },
  { name: 'S3_PUBLIC_BUCKET', label: 'אחסון · דלי ציבורי', importance: 'production', secret: false, group: 'storage', help: 'הדלי שבו נשמרות תמונות שמוצגות באתר.' },
  { name: 'S3_PRIVATE_BUCKET', label: 'אחסון · דלי פרטי', importance: 'optional', secret: false, group: 'storage', help: 'דלי לקבצים שאינם ציבוריים. נגישים רק דרך קישור חתום לזמן קצר. בלעדיו העלאת קובץ פרטי נחסמת – קובץ פרטי לעולם לא נשמר בדלי הציבורי.' },
  { name: 'S3_PUBLIC_BASE_URL', label: 'אחסון · כתובת CDN', importance: 'production', secret: false, group: 'storage', help: 'הכתובת הפומבית שממנה מוגשות התמונות, על הדומיין של העסק, למשל https://media.example.co.il. קובעים אותה לפני שמעלים תמונות אמיתיות: כל תמונה נשמרת עם הכתובת שבה הועלתה, ואחרי החלפה התמונות הקודמות לא מופיעות באתר.' },

  { name: 'EMAIL_API_URL', label: 'מייל · כתובת API', importance: 'optional', secret: false, group: 'email',
    help: 'שירות שליחת מייל בפרוטוקול HTTP תואם Resend. ריק = התראות מייל כבויות (הפניות עדיין נשמרות).' },
  { name: 'EMAIL_API_KEY', label: 'מייל · מפתח', importance: 'optional', secret: true, group: 'email', help: 'מפתח ה-API של שירות המייל.' },
  { name: 'EMAIL_FROM', label: 'מייל · שולח', importance: 'optional', secret: false, group: 'email', help: 'כתובת השולח המאומתת בשירות המייל.' },
  { name: 'EMAIL_DEFAULT_TO', label: 'מייל · נמען ברירת מחדל', importance: 'optional', secret: false, group: 'email',
    help: 'לאן נשלחות התראות כל עוד בהגדרות האתר אין "מייל לקבלת פניות" ואין מייל ציבורי – למשל המייל של מנהל האתר. כתובת שבעל האתר מגדיר בהגדרות האתר תמיד גוברת. ריק = בלי כתובת בהגדרות לא נשלחת התראה.' },
  { name: 'EMAIL_OVERRIDE_TO', label: 'מייל · הפניה לכתובת בדיקה', importance: 'optional', secret: false, group: 'email',
    help: 'לסביבת בדיקות (preview) בלבד: כל ההתראות נשלחות לכתובת הזו, מה שלא יהיה בהגדרות האתר, כדי שפנייה של בדיקה לא תגיע לעסק אמיתי. בפרודקשן משאירים ריק.' },

  { name: 'CRON_SECRET', label: 'סוד למשימות מתוזמנות', importance: 'production', secret: true, group: 'jobs',
    help: 'מגן על המשימה המתוזמנת (/api/cron): שליחה חוזרת של התראות מייל שנכשלו, ומחיקה לפי מדיניות השמירה – פניות שנמחקו, ספאם ויומנים. Vercel Cron שולח אותו בכותרת Authorization באופן אוטומטי. נדרש בפרודקשן. 32 תווים לפחות. יצירה: 40 תווים אקראיים (אותיות וספרות) ממחולל סיסמאות, או openssl rand -hex 32' },
  { name: 'MAINTENANCE_INTERVAL_MINUTES', label: 'כל כמה דקות התחזוקה צפויה לרוץ', importance: 'optional', secret: false, echo: true, group: 'jobs',
    help: 'ברירת מחדל 1440 (פעם ביום, כמו התזמון ב-vercel.json). קובע מתי מסך מצב המערכת מתריע שהתחזוקה לא רצה. אם מתזמנים לעיתים קרובות יותר, יש לעדכן גם כאן. בין 5 ל-1440.' },
  { name: 'CSP_SCRIPT_SRC_EXTRA', label: 'מקורות סקריפט נוספים', importance: 'optional', secret: false, echo: true, group: 'core',
    help: 'רשימת דומיינים מופרדים ברווח שמותר לטעון מהם סקריפטים, למשל https://www.googletagmanager.com. נדרש רק כשמפעילים כלי מדידה חיצוני.' },
  { name: 'CSP_CONNECT_SRC_EXTRA', label: 'יעדי תקשורת נוספים', importance: 'optional', secret: false, echo: true, group: 'core',
    help: 'רשימת דומיינים מופרדים ברווח שמותר לשלוח אליהם נתונים, למשל https://*.google-analytics.com. נדרש רק כשמפעילים כלי מדידה חיצוני.' },
  { name: 'TRUSTED_PROXY_COUNT', label: 'מספר פרוקסי אמינים', importance: 'optional', secret: false, echo: true, group: 'core',
    help: 'כמה שרתי תיווך (CDN/Load balancer) עומדים לפני האפליקציה בפועל. קובע איזה ערך ב-X-Forwarded-For נחשב אמין לצורך הגבלת קצב. הערך חייב להתאים למציאות: מספר גבוה מדי מאפשר לתוקף לזייף כתובת ולעקוף את הגבלת הקצב, ו-0 (חשיפה ישירה) גורם להגבלה להיות משותפת לכל המבקרים. ברירת מחדל 1.' },
  { name: 'CLIENT_IP_HEADER', label: 'כותרת כתובת המבקר', importance: 'optional', secret: false, echo: true, group: 'core',
    help: 'מאיזו כותרת לקרוא את כתובת המבקר. ברירת מחדל: x-forwarded-for, לפי TRUSTED_PROXY_COUNT (מתאים ל-Vercel). מגדירים x-real-ip, cf-connecting-ip, true-client-ip או fly-client-ip רק כשהשרת שלפני האפליקציה כותב את הכותרת הזו בעצמו ודורס כל ערך שהגיע מהדפדפן – אחרת כל מבקר יכול לכתוב בה כתובת אחרת ולעקוף את הגבלת הקצב. מתעלמים ממנו כש-TRUSTED_PROXY_COUNT=0.' },
  { name: 'DISABLE_RATE_LIMIT', label: 'כיבוי הגבלת קצב', importance: 'optional', secret: false, echo: true, group: 'core',
    help: 'true רק לבדיקות אוטומטיות במחשב מקומי או ב-CI. מתעלמים ממנו בפרודקשן, בכל פריסה ב-Vercel ובסביבת preview שכתובתה ציבורית – שם הגבלת הקצב תמיד פעילה.' },
  { name: 'QA_FIXTURES', label: 'דפי בדיקה', importance: 'optional', secret: false, echo: true, group: 'core',
    help: 'on רק לבדיקות אוטומטיות במחשב מקומי או ב-CI: מפעיל את טופס הייחוס ואת הדף ‎/qa/forms‎ שמציג אותו. כבוי כברירת מחדל, ומתעלמים ממנו בפרודקשן, בכל פריסה ב-Vercel ובסביבת preview שכתובתה ציבורית.' },
];

/** Single-address headers a proxy can be trusted to write, when the deployment says so. */
export const CLIENT_IP_HEADERS = ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'fly-client-ip'] as const;

export const envSchema = z.object({
  APP_ENV: z.enum(['development', 'preview', 'production']).default('development'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SITE_URL: z.string().url().default('http://localhost:3000'),

  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET חייב להיות באורך 32 תווים לפחות')
    .default('development-only-session-secret-change-me!!'),

  CONTENT_DB_URL: z.string().min(1).default('file:./.data/public.db'),
  CONTENT_DB_READ_TOKEN: z.string().optional(),
  CONTENT_DB_WRITE_TOKEN: z.string().optional(),
  ADMIN_DB_URL: z.string().min(1).default('file:./.data/admin.db'),
  ADMIN_DB_AUTH_TOKEN: z.string().optional(),

  ADMIN_EMAILS: z.string().default(''),
  ADMIN_PASSWORD_HASH: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().url().optional(),

  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('auto'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_BUCKET: z.string().optional(),
  S3_PRIVATE_BUCKET: z.string().optional(),
  S3_PUBLIC_BASE_URL: z.string().url().optional(),

  // The key goes in EMAIL_API_KEY. An address with `user:password@` is
  // refused by fetch itself, and its error message would carry the password
  // into the admin's delivery status.
  EMAIL_API_URL: z.string().url()
    .refine((value) => { try { const url = new URL(value); return !url.username && !url.password; } catch { return false; } },
      'הכתובת כוללת שם משתמש או סיסמה; את המפתח מגדירים ב-EMAIL_API_KEY')
    .optional(),
  EMAIL_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  // One address each, with nothing that could add a header or a second
  // recipient (the outbox checks them again, `@core/integrations/email-recipients`).
  EMAIL_DEFAULT_TO: z.string().regex(EMAIL_ADDRESS, 'כתובת מייל אחת, למשל owner@example.co.il').optional(),
  EMAIL_OVERRIDE_TO: z.string().regex(EMAIL_ADDRESS, 'כתובת מייל אחת, למשל tests@example.co.il').optional(),

  CSP_SCRIPT_SRC_EXTRA: z.string().optional(),
  CSP_CONNECT_SRC_EXTRA: z.string().optional(),

  CRON_SECRET: z.string().min(32).optional(),
  MAINTENANCE_INTERVAL_MINUTES: z.coerce.number().int().min(5).max(1440).default(1440),
  TRUSTED_PROXY_COUNT: z.coerce.number().int().min(0).max(10).default(1),
  CLIENT_IP_HEADER: z.preprocess(
    (value) => (typeof value === 'string' ? value.toLowerCase() : value),
    z.enum(CLIENT_IP_HEADERS).optional(),
  ),
  DISABLE_RATE_LIMIT: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  QA_FIXTURES: z.enum(['on', 'off']).default('off'),

});

export type RawEnv = z.infer<typeof envSchema>;
