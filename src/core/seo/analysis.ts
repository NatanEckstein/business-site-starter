/**
 * SEO COACHING.
 *
 * Requirement: it is not enough that the system *supports* a meta description.
 * The person editing the page must understand what it is, what to write, how
 * long it should be, and whether what they typed has a problem.
 *
 * This module turns a page's SEO values into plain-Hebrew findings the editor
 * screen shows inline. It is pure — no database, no server-only import — so the
 * same rules run in the browser while typing and on the server before saving.
 */

export type FindingLevel = 'error' | 'warning' | 'ok' | 'tip';

export type SeoFindingCode =
  | 'title_missing' | 'title_short' | 'title_long' | 'title_ok' | 'title_duplicate' | 'title_same_as_heading'
  | 'description_missing' | 'description_short' | 'description_long' | 'description_ok'
  | 'image_missing' | 'slug_long' | 'slug_meaningless' | 'content_thin' | 'noindex';

export interface SeoFinding {
  /** Stable, machine-readable name of the finding — for filters and AI tools. */
  code: SeoFindingCode;
  level: FindingLevel;
  field: 'title' | 'description' | 'image' | 'slug' | 'content' | 'general';
  message: string;
  /** What to do about it, in one sentence. */
  action?: string;
}

export const SEO_GUIDANCE = {
  title: {
    label: 'כותרת לגוגל (SEO title)',
    help: 'הכותרת הכחולה שמופיעה בתוצאות החיפוש. לא חייבת להיות זהה לכותרת שעל הדף. כדאי שתכלול את מה שהעסק עושה ואת העיר או התחום, ותתחיל במילה החשובה.',
    min: 30,
    max: 60,
    lengthHint: 'האורך המומלץ הוא 30–60 תווים. מעבר לזה גוגל חותך.',
    example: 'עיצוב גינות בירושלים · שם העסק',
  },
  description: {
    label: 'תיאור לגוגל (meta description)',
    help: 'שתי שורות שמופיעות מתחת לכותרת בתוצאות החיפוש. הן לא משפיעות ישירות על הדירוג, אבל כן על מספר האנשים שילחצו. כתוב מה מקבלים ולמה כדאי להיכנס, בגובה העיניים.',
    min: 70,
    max: 155,
    lengthHint: 'האורך המומלץ הוא 70–155 תווים.',
    example: 'מתכננים ומבצעים גינות פרטיות בירושלים והסביבה, משלב הרעיון ועד ההשקיה. מגיעים לסיור ומכינים הצעה מסודרת.',
  },
  image: {
    label: 'תמונת שיתוף',
    help: 'התמונה שתופיע כשמישהו ישתף את הדף בוואטסאפ, בפייסבוק או בלינקדאין. מידה מומלצת 1200×630. בלי תמונה השיתוף נראה ריק.',
  },
  slug: {
    label: 'כתובת הדף',
    help: 'החלק האחרון בכתובת האתר. קצר, באנגלית, עם מקפים בין מילים. אחרי שהדף פורסם עדיף לא לשנות; אם משנים, המערכת יוצרת הפניה אוטומטית מהכתובת הישנה.',
  },
} as const;

export interface SeoAnalysisInput {
  title?: string;
  description?: string;
  imageId?: string | null;
  slug?: string;
  /** The page's own visible heading, to compare against the SEO title. */
  pageTitle?: string;
  /** Plain-text body, used for the "thin content" check. */
  bodyText?: string;
  /** Titles already used by other pages, for the duplicate check. */
  otherTitles?: string[];
  noindex?: boolean;
}

export function analyzeSeo(input: SeoAnalysisInput): SeoFinding[] {
  const findings: SeoFinding[] = [];
  const title = (input.title ?? '').trim();
  const description = (input.description ?? '').trim();

  // ── Title
  if (!title) {
    findings.push({
      code: 'title_missing', level: 'warning', field: 'title',
      message: 'לא הוגדרה כותרת לגוגל, ולכן תוצג כותרת ברירת המחדל של האתר.',
      action: `כתוב כותרת של ${SEO_GUIDANCE.title.min}–${SEO_GUIDANCE.title.max} תווים שמתארת את הדף הזה.`,
    });
  } else if (title.length < SEO_GUIDANCE.title.min) {
    findings.push({
      code: 'title_short', level: 'warning', field: 'title',
      message: `הכותרת קצרה (${title.length} תווים) ולא מנצלת את המקום בתוצאות החיפוש.`,
      action: SEO_GUIDANCE.title.lengthHint,
    });
  } else if (title.length > SEO_GUIDANCE.title.max) {
    findings.push({
      code: 'title_long', level: 'warning', field: 'title',
      message: `הכותרת ארוכה (${title.length} תווים) וגוגל כנראה יחתוך אותה.`,
      action: SEO_GUIDANCE.title.lengthHint,
    });
  } else {
    findings.push({ code: 'title_ok', level: 'ok', field: 'title', message: `אורך הכותרת תקין (${title.length} תווים).` });
  }

  if (title && input.otherTitles?.some((other) => other.trim() && other.trim() === title)) {
    findings.push({
      code: 'title_duplicate', level: 'error', field: 'title',
      message: 'כותרת זהה כבר קיימת בדף אחר באתר.',
      action: 'שני דפים עם אותה כותרת מתחרים זה בזה בגוגל. תן לכל דף כותרת משלו.',
    });
  }

  // ── Description
  if (!description) {
    findings.push({
      code: 'description_missing', level: 'warning', field: 'description',
      message: 'לא הוגדר תיאור לגוגל. גוגל יבחר קטע טקסט מהדף במקומך.',
      action: `כתוב ${SEO_GUIDANCE.description.min}–${SEO_GUIDANCE.description.max} תווים שמסבירים מה יש בדף הזה.`,
    });
  } else if (description.length < SEO_GUIDANCE.description.min) {
    findings.push({
      code: 'description_short', level: 'tip', field: 'description',
      message: `התיאור קצר (${description.length} תווים).`,
      action: SEO_GUIDANCE.description.lengthHint,
    });
  } else if (description.length > SEO_GUIDANCE.description.max) {
    findings.push({
      code: 'description_long', level: 'warning', field: 'description',
      message: `התיאור ארוך (${description.length} תווים) וייחתך בתוצאות החיפוש.`,
      action: SEO_GUIDANCE.description.lengthHint,
    });
  } else {
    findings.push({ code: 'description_ok', level: 'ok', field: 'description', message: `אורך התיאור תקין (${description.length} תווים).` });
  }

  // ── Share image
  if (!input.imageId) {
    findings.push({
      code: 'image_missing', level: 'tip', field: 'image',
      message: 'לא נבחרה תמונת שיתוף.',
      action: 'בלי תמונה, שיתוף בוואטסאפ או בפייסבוק נראה ריק. בחר תמונה במידות 1200×630.',
    });
  }

  // ── Slug
  const slug = (input.slug ?? '').trim();
  if (slug) {
    if (slug.length > 60) {
      findings.push({ code: 'slug_long', level: 'tip', field: 'slug', message: 'כתובת הדף ארוכה.', action: 'כתובת קצרה קלה יותר לזכירה ולשיתוף.' });
    }
    if (/^\d+$/.test(slug) || /^item-/.test(slug)) {
      findings.push({
        code: 'slug_meaningless', level: 'warning', field: 'slug',
        message: 'כתובת הדף אינה אומרת כלום למי שרואה אותה.',
        action: 'החלף למילים באנגלית שמתארות את הדף, למשל /garden-design.',
      });
    }
  }

  // ── Content depth
  const words = (input.bodyText ?? '').trim().split(/\s+/).filter(Boolean).length;
  if (input.bodyText !== undefined && words > 0 && words < 120) {
    findings.push({
      code: 'content_thin', level: 'tip', field: 'content',
      message: `יש בדף מעט טקסט (${words} מילים).`,
      action: 'דף עם מעט מאוד תוכן מתקשה לדרג. הוסף הסבר אמיתי על מה שהעסק עושה בדף הזה.',
    });
  }

  if (input.noindex) {
    findings.push({
      code: 'noindex', level: 'warning', field: 'general',
      message: 'הדף מסומן כלא מיועד לגוגל (noindex).',
      action: 'אם זה לא מכוון, כבה את האפשרות – אחרת הדף לא יופיע בחיפוש.',
    });
  }

  if (title && input.pageTitle && title === input.pageTitle && title.length < SEO_GUIDANCE.title.min) {
    findings.push({
      code: 'title_same_as_heading', level: 'tip', field: 'title',
      message: 'כותרת גוגל זהה לכותרת שעל הדף.',
      action: 'זה בסדר, אבל בכותרת לגוגל כדאי להוסיף גם את תחום העיסוק או העיר.',
    });
  }

  return findings;
}

/** A single 0–100 score for the admin dashboard. */
export function seoScore(findings: SeoFinding[]): number {
  let score = 100;
  for (const finding of findings) {
    if (finding.level === 'error') score -= 30;
    else if (finding.level === 'warning') score -= 12;
    else if (finding.level === 'tip') score -= 4;
  }
  return Math.max(0, Math.min(100, score));
}

/** Live preview of how the page looks in Google. */
export function searchPreview(input: { title?: string; description?: string; url: string; siteName?: string }) {
  const truncate = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
  return {
    title: truncate((input.title || input.siteName || '').trim(), SEO_GUIDANCE.title.max),
    description: truncate((input.description || '').trim(), SEO_GUIDANCE.description.max),
    url: input.url,
  };
}
