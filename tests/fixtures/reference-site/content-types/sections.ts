// Test fixture: part of the reference site's content types (see ./index.ts),
// not `src/site/content-types/sections.ts`.
import type { ListField } from '@core/content/fields';

/**
 * Field groups that several content types reuse as page sections.
 *
 * FAQs and testimonials are not content types of their own in this template:
 * they live inside the page that shows them (home, a service, a general page),
 * so the owner edits them where they appear and nothing is published that no
 * page renders. The matching components are `FaqList` and `Testimonials` in
 * `src/site/sections/`, and `faqItems()` / `testimonialItems()` below read the
 * stored values back in the shape those components take.
 */

export function faqField(options: { section?: string; help?: string } = {}): ListField {
  return {
    kind: 'list', name: 'faqs', label: 'שאלות נפוצות', addLabel: 'הוספת שאלה', itemLabelField: 'question',
    maxItems: 12, section: options.section ?? 'שאלות נפוצות',
    help: options.help ?? 'שאלות שלקוחות באמת שואלים, עם תשובה ישרה. מוצגות בתחתית העמוד ומסומנות לגוגל כשאלות ותשובות.',
    of: [
      { kind: 'text', name: 'question', label: 'השאלה', required: true, maxLength: 160 },
      { kind: 'richtext', name: 'answer', label: 'התשובה', required: true, rows: 4,
        help: 'ענה כמו שהיית עונה בטלפון. תשובה שמתחמקת גרועה מלא לענות בכלל.' },
    ],
  };
}

export function testimonialsField(options: { section?: string } = {}): ListField {
  return {
    kind: 'list', name: 'testimonials', label: 'המלצות', addLabel: 'הוספת המלצה', itemLabelField: 'name',
    maxItems: 8, section: options.section ?? 'המלצות',
    help: 'רק ציטוטים אמיתיים, ורק באישור הלקוח. המלצה מוצגת באתר רק אחרי שסימנת שהלקוח אישר אותה.',
    of: [
      { kind: 'textarea', name: 'quote', label: 'הציטוט', required: true, rows: 3, maxLength: 480,
        help: 'במילים של הלקוח. ציטוט ספציפי משכנע יותר מ"שירות מעולה".' },
      { kind: 'text', name: 'name', label: 'שם הממליץ', required: true, width: 'half', maxLength: 80 },
      { kind: 'text', name: 'role', label: 'תפקיד או עסק', width: 'half', maxLength: 80,
        help: 'למשל "בעלת חנות פרחים, רמת גן". אפשר להשאיר ריק.' },
      { kind: 'boolean', name: 'approved', label: 'הלקוח אישר את הנוסח ואת הפרטים', default: false,
        onLabel: 'מאושרת להצגה', offLabel: 'מוסתרת' },
    ],
  };
}

export interface FaqItem { question: string; answer: string }
export interface TestimonialItem { quote: string; name: string; role: string }

function records(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object') : [];
}

/** The FAQ items stored on an entry, complete ones only. */
export function faqItems(data: Record<string, unknown> | undefined): FaqItem[] {
  return records(data?.faqs)
    .map((item) => ({ question: String(item.question ?? '').trim(), answer: String(item.answer ?? '').trim() }))
    .filter((item) => item.question && item.answer);
}

/** The testimonials stored on an entry that the customer approved. */
export function testimonialItems(data: Record<string, unknown> | undefined): TestimonialItem[] {
  return records(data?.testimonials)
    .filter((item) => item.approved === true)
    .map((item) => ({ quote: String(item.quote ?? '').trim(), name: String(item.name ?? '').trim(), role: String(item.role ?? '').trim() }))
    .filter((item) => item.quote && item.name);
}
