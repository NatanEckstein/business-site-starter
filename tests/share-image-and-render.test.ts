import { beforeAll, describe, expect, it } from 'vitest';
import { ensureSchemas } from '@core/db/client';
import { prepareOgTitleLines, ogFontSize } from '@core/seo/og-text';
import { shareImageUrl } from '@core/seo/share-image';
import { readEntry, readList, readSingleton } from '@core/content/render';
import { createEntry, publishEntry, SYSTEM_ACTOR } from '@core/content/entries';

beforeAll(async () => {
  await ensureSchemas();
});

/**
 * A share image that is generated rather than uploaded is the difference
 * between a WhatsApp link that looks deliberate and one that looks broken.
 */
describe('generated share image', () => {
  it('wraps a Hebrew title onto readable lines', () => {
    const lines = prepareOgTitleLines('עיצוב וביצוע גינות פרטיות בירושלים והסביבה, מהתכנון ועד ההשקיה');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.length).toBeLessThanOrEqual(3);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(27);
  });

  it('keeps a short title on one line', () => {
    expect(prepareOgTitleLines('שיפוצים בירושלים')).toEqual(['שיפוצים בירושלים']);
  });

  it('truncates rather than cutting a word in half', () => {
    const lines = prepareOgTitleLines('מילה '.repeat(40));
    expect(lines).toHaveLength(3);
    expect(lines[2]!.endsWith('…')).toBe(true);
  });

  it('never splits a single long word into nothing', () => {
    expect(prepareOgTitleLines('אנציקלופדיהמאודארוכהבליהפסקות')[0]).toBeTruthy();
  });

  it('handles an empty title', () => {
    expect(prepareOgTitleLines('   ')).toEqual([]);
  });

  it('shrinks the type as the title grows', () => {
    expect(ogFontSize(1)).toBeGreaterThan(ogFontSize(2));
    expect(ogFontSize(2)).toBeGreaterThan(ogFontSize(3));
  });

  it('names the page in its URL, never the words to draw', () => {
    const url = new URL(shareImageUrl('/services/branding', 'שירותים ושאלות'), 'https://x.test');
    expect(url.pathname).toBe('/og');
    expect(url.searchParams.get('path')).toBe('/services/branding');
    expect(url.searchParams.has('title')).toBe(false);
    expect(url.search).not.toContain(encodeURIComponent('שירותים'));
    // The version changes with the title, so a platform caching by URL refetches after an edit.
    expect(shareImageUrl('/services/branding', 'אחר')).not.toBe(url.pathname + url.search);
  });
});

/**
 * Preview renders the real page from the working copy. Outside a request there
 * is no draft-mode cookie, so these helpers must behave exactly like the
 * published readers — which is what a visitor gets.
 */
describe('render helpers without preview', () => {
  it('reads only published content', async () => {
    const draft = await createEntry(
      'post',
      { slug: 'preview-draft', title: 'טיוטה לתצוגה', data: { excerpt: 'תקציר', body: 'גוף' } },
      SYSTEM_ACTOR,
    );
    expect(await readEntry('post', 'preview-draft')).toBeNull();

    await publishEntry(draft.id, SYSTEM_ACTOR);
    expect((await readEntry('post', 'preview-draft'))?.title).toBe('טיוטה לתצוגה');
  });

  it('lists and reads singletons', async () => {
    expect(Array.isArray(await readList('post', { limit: 5 }))).toBe(true);
    expect(await readSingleton('home')).toBeDefined();
  });
});

describe('bidi visual ordering', () => {
  it('reverses a Hebrew line so it draws correctly', async () => {
    const { toVisualOrder } = await import('@core/seo/og-text');
    expect(toVisualOrder('שלום')).toBe('םולש');
    expect(toVisualOrder('עיצוב גינות')).toBe('תוניג בוציע');
  });

  it('leaves a Latin-only line alone', async () => {
    const { toVisualOrder } = await import('@core/seo/og-text');
    expect(toVisualOrder('Hello world')).toBe('Hello world');
    expect(toVisualOrder('')).toBe('');
  });

  it('keeps an embedded Latin word readable inside Hebrew', async () => {
    const { toVisualOrder } = await import('@core/seo/og-text');
    const visual = toVisualOrder('עובדים עם Google כבר שנים');
    expect(visual).toContain('Google');
    expect(visual).not.toContain('elgooG');
    // The Latin run sits where the reader expects it: after the reversed tail.
    expect(visual.indexOf('Google')).toBeGreaterThan(0);
  });

  it('keeps numbers and prices readable', async () => {
    const { toVisualOrder } = await import('@core/seo/og-text');
    expect(toVisualOrder('החל מ-1200 שקלים')).toContain('1200');
    expect(toVisualOrder('טלפון 050-1234567')).toContain('050-1234567');
  });

  it('mirrors paired punctuation', async () => {
    const { toVisualOrder } = await import('@core/seo/og-text');
    const visual = toVisualOrder('(שלום)');
    expect(visual.startsWith('(')).toBe(true);
    expect(visual.endsWith(')')).toBe(true);
  });

  it('round-trips: reversing the visual order returns the logical one', async () => {
    const { toVisualOrder } = await import('@core/seo/og-text');
    expect(toVisualOrder(toVisualOrder('שלום עולם'))).toBe('שלום עולם');
  });

  it('keeps a price or a percentage whole: separators, currency and percent stay with the number', async () => {
    const { toVisualOrder } = await import('@core/seo/og-text');
    expect(toVisualOrder('(מחיר: ₪1,200)')).toBe('(₪1,200 :ריחמ)');
    expect(toVisualOrder('הנחה של 20% לחברים')).toContain('20%');
    // A comma after a word is still punctuation of the Hebrew sentence, not part of the word.
    expect(toVisualOrder('עובדים עם Google, כבר שנים')).toContain(',Google');
  });

  it('in a left-to-right line, reorders only the Hebrew or Arabic phrase, in place', async () => {
    const { toVisualOrder } = await import('@core/seo/og-text');
    expect(toVisualOrder('Hello world', 'ltr')).toBe('Hello world');
    expect(toVisualOrder('Prices for תיקון מזגנים in 2026', 'ltr')).toBe('Prices for םינגזמ ןוקית in 2026');
    // A number inside the phrase stays in it, the way a browser draws it.
    expect(toVisualOrder('Visit מחיר 100 שקל now', 'ltr')).toBe('Visit לקש 100 ריחמ now');
  });
});

/**
 * The renderer shapes Arabic itself only after reversing each word, so the
 * letters come out reversed and apart. The engine shapes it first, into the
 * presentation forms a browser would choose, and reorders it like Hebrew.
 */
describe('Arabic shaping', () => {
  const codes = (text: string) => [...text].map((char) => char.codePointAt(0));

  it('gives each letter the form its neighbours call for', async () => {
    const { shapeArabic } = await import('@core/seo/og-text');
    // meem initial, reh final (reh never joins forward), hah initial, beh medial, alef final
    expect(codes(shapeArabic('مرحبا'))).toEqual([0xfee3, 0xfeae, 0xfea3, 0xfe92, 0xfe8e]);
    // dal isolated, then beh isolated: dal does not join the letter after it
    expect(codes(shapeArabic('دب'))).toEqual([0xfea9, 0xfe8f]);
    // alef maksura at the end of a word, after a joining letter
    expect(codes(shapeArabic('على'))).toEqual([0xfecb, 0xfee0, 0xfef0]);
  });

  it('joins lam and alef into one ligature', async () => {
    const { shapeArabic } = await import('@core/seo/og-text');
    expect(codes(shapeArabic('لا'))).toEqual([0xfefb]);
    expect(codes(shapeArabic('سلام'))).toEqual([0xfeb3, 0xfefc, 0xfee1]);
  });

  it('lets harakat sit on a letter without breaking the join', async () => {
    const { shapeArabic } = await import('@core/seo/og-text');
    expect(codes(shapeArabic('مَرْحَبًا'))).toEqual([0xfee3, 0x064e, 0xfeae, 0x0652, 0xfea3, 0x064e, 0xfe92, 0x064b, 0xfe8e]);
  });

  it('shapes loan letters, keeping an isolated one as typed', async () => {
    const { shapeArabic } = await import('@core/seo/og-text');
    expect(codes(shapeArabic('ڤيلا'))).toEqual([0xfb6c, 0xfef4, 0xfefc]);
    expect(shapeArabic('پ')).toBe('پ');
  });

  it('leaves text with no Arabic letter exactly as it was', async () => {
    const { shapeArabic } = await import('@core/seo/og-text');
    for (const text of ['שלום', 'Hello', '2026', '']) expect(shapeArabic(text)).toBe(text);
  });

  it('draws an Arabic line in visual order: shaped, reversed, numbers and brackets kept readable', async () => {
    const { shapeArabic, toVisualOrder } = await import('@core/seo/og-text');
    const visual = toVisualOrder('تصميم 2026 (جديد)');
    expect(visual).toContain('2026');
    expect(visual.startsWith('(')).toBe(true);
    expect(visual.endsWith(shapeArabic('تصميم').split('').reverse().join(''))).toBe(true);
  });
});
