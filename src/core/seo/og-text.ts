/**
 * Text preparation for the generated share image.
 *
 * Pure, and therefore testable: the image renderer cannot measure text, so the
 * wrapping has to be decided here. Hebrew has no capitals and fairly uniform
 * letter widths, which makes a character budget a good enough approximation —
 * and a predictable one.
 */

export interface OgTextOptions {
  /** Characters that fit on one line at the chosen size. */
  charsPerLine?: number;
  maxLines?: number;
}

export function prepareOgTitleLines(title: string, options: OgTextOptions = {}): string[] {
  const charsPerLine = options.charsPerLine ?? 26;
  const maxLines = options.maxLines ?? 3;
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= charsPerLine || current === '') {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);

  // A title that did not fit is truncated on its last line rather than cut
  // mid-word, so the image never ends in a fragment.
  if (lines.length === maxLines) {
    const consumed = lines.join(' ').length;
    if (consumed < title.trim().length) {
      const last = lines[maxLines - 1]!;
      lines[maxLines - 1] = last.length > charsPerLine - 1 ? `${last.slice(0, charsPerLine - 1)}…` : `${last}…`;
    }
  }
  return lines;
}

/** The font size that keeps a title of this length readable at 1200×630. */
export function ogFontSize(lineCount: number): number {
  return lineCount >= 3 ? 64 : lineCount === 2 ? 76 : 88;
}

// ── Arabic shaping ──────────────────────────────────────────────────────────

/**
 * An Arabic letter takes one of up to four shapes — on its own, at the start,
 * in the middle or at the end of a word — and lam followed by alef becomes a
 * single ligature. A browser shapes text for us; the image renderer does it
 * inside each word it draws, after it has reversed the word itself, and that
 * collides with the reordering below and with its own word layout: the letters
 * come out reversed and apart.
 *
 * So Arabic is shaped here, into the Unicode presentation forms (U+FB50–FDFF,
 * U+FE70–FEFF), and from then on is drawn like Hebrew: one character, one
 * glyph, in visual order. The letters covered are the Arabic alphabet
 * (U+0621–064A) and the loan letters پ چ ژ ڤ ک گ ی. A font for an Arabic share
 * image has to map these presentation forms; `share-image-fonts` checks it.
 */

type Joining = 'D' | 'R' | 'C' | 'U';

/** Dual-joining: isolated, final, initial, medial forms in a row. */
const dual = (first: number) => [first, first + 1, first + 2, first + 3] as const;
/** Right-joining: isolated and final. */
const right = (first: number) => [first, first + 1] as const;

const ARABIC_LETTERS = new Map<number, { joining: Joining; forms: readonly number[]; isolatedIsBase?: boolean }>([
  [0x0621, { joining: 'U', forms: [0xfe80] }],
  [0x0622, { joining: 'R', forms: right(0xfe81) }],
  [0x0623, { joining: 'R', forms: right(0xfe83) }],
  [0x0624, { joining: 'R', forms: right(0xfe85) }],
  [0x0625, { joining: 'R', forms: right(0xfe87) }],
  [0x0626, { joining: 'D', forms: dual(0xfe89) }],
  [0x0627, { joining: 'R', forms: right(0xfe8d) }],
  [0x0628, { joining: 'D', forms: dual(0xfe8f) }],
  [0x0629, { joining: 'R', forms: right(0xfe93) }],
  [0x062a, { joining: 'D', forms: dual(0xfe95) }],
  [0x062b, { joining: 'D', forms: dual(0xfe99) }],
  [0x062c, { joining: 'D', forms: dual(0xfe9d) }],
  [0x062d, { joining: 'D', forms: dual(0xfea1) }],
  [0x062e, { joining: 'D', forms: dual(0xfea5) }],
  [0x062f, { joining: 'R', forms: right(0xfea9) }],
  [0x0630, { joining: 'R', forms: right(0xfeab) }],
  [0x0631, { joining: 'R', forms: right(0xfead) }],
  [0x0632, { joining: 'R', forms: right(0xfeaf) }],
  [0x0633, { joining: 'D', forms: dual(0xfeb1) }],
  [0x0634, { joining: 'D', forms: dual(0xfeb5) }],
  [0x0635, { joining: 'D', forms: dual(0xfeb9) }],
  [0x0636, { joining: 'D', forms: dual(0xfebd) }],
  [0x0637, { joining: 'D', forms: dual(0xfec1) }],
  [0x0638, { joining: 'D', forms: dual(0xfec5) }],
  [0x0639, { joining: 'D', forms: dual(0xfec9) }],
  [0x063a, { joining: 'D', forms: dual(0xfecd) }],
  [0x0641, { joining: 'D', forms: dual(0xfed1) }],
  [0x0642, { joining: 'D', forms: dual(0xfed5) }],
  [0x0643, { joining: 'D', forms: dual(0xfed9) }],
  [0x0644, { joining: 'D', forms: dual(0xfedd) }],
  [0x0645, { joining: 'D', forms: dual(0xfee1) }],
  [0x0646, { joining: 'D', forms: dual(0xfee5) }],
  [0x0647, { joining: 'D', forms: dual(0xfee9) }],
  [0x0648, { joining: 'R', forms: right(0xfeed) }],
  // Alef maksura's initial and medial forms are not next to the other two.
  [0x0649, { joining: 'D', forms: [0xfeef, 0xfef0, 0xfbe8, 0xfbe9] }],
  [0x064a, { joining: 'D', forms: dual(0xfef1) }],
  // Loan letters. Many Arabic fonts lack their isolated presentation form, and
  // the plain letter draws the same shape, so an isolated one stays as it is.
  [0x067e, { joining: 'D', forms: dual(0xfb56), isolatedIsBase: true }],
  [0x0686, { joining: 'D', forms: dual(0xfb7a), isolatedIsBase: true }],
  [0x0698, { joining: 'R', forms: right(0xfb8a), isolatedIsBase: true }],
  [0x06a4, { joining: 'D', forms: dual(0xfb6a), isolatedIsBase: true }],
  [0x06a9, { joining: 'D', forms: dual(0xfb8e), isolatedIsBase: true }],
  [0x06af, { joining: 'D', forms: dual(0xfb92), isolatedIsBase: true }],
  [0x06cc, { joining: 'D', forms: dual(0xfbfc), isolatedIsBase: true }],
]);

/** Lam followed by one of these alefs: [isolated, final] ligature. */
const LAM_ALEF = new Map<number, readonly [number, number]>([
  [0x0622, [0xfef5, 0xfef6]],
  [0x0623, [0xfef7, 0xfef8]],
  [0x0625, [0xfef9, 0xfefa]],
  [0x0627, [0xfefb, 0xfefc]],
]);

/** Harakat and other marks: they sit on a letter and do not break a join. */
const TRANSPARENT = /[ؐ-ًؚ-ٰٟۖ-ۭ]/;

function joiningOf(char: string | undefined): Joining {
  if (char === undefined) return 'U';
  const code = char.codePointAt(0)!;
  if (code === 0x0640 || code === 0x200d) return 'C'; // tatweel, zero-width joiner
  return ARABIC_LETTERS.get(code)?.joining ?? 'U';
}

/** Arabic letters replaced by the presentation form their neighbours call for. */
export function shapeArabic(text: string): string {
  if (!/[ء-يپچژڤکگی]/.test(text)) return text;
  const chars = [...text];
  const neighbour = (from: number, step: 1 | -1) => {
    for (let i = from + step; i >= 0 && i < chars.length; i += step) {
      if (!TRANSPARENT.test(chars[i]!)) return chars[i];
    }
    return undefined;
  };

  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i]!;
    const letter = ARABIC_LETTERS.get(char.codePointAt(0)!);
    if (!letter) {
      out += char;
      continue;
    }
    const before = joiningOf(neighbour(i, -1));
    const joinsBefore = before === 'D' || before === 'C';

    const ligature = char === 'ل' ? LAM_ALEF.get(chars[i + 1]?.codePointAt(0) ?? 0) : undefined;
    if (ligature) {
      out += String.fromCodePoint(joinsBefore ? ligature[1] : ligature[0]);
      i++;
      continue;
    }

    const after = joiningOf(neighbour(i, 1));
    const joinsAfter = letter.joining === 'D' && after !== 'U';
    const form = joinsBefore ? (joinsAfter ? 3 : 1) : joinsAfter ? 2 : 0;
    out += form === 0 && letter.isolatedIsBase ? char : String.fromCodePoint(letter.forms[form] ?? letter.forms[0]!);
  }
  return out;
}

// ── Bidi ────────────────────────────────────────────────────────────────────

/**
 * The image renderer lays glyphs out in the order it receives them and does not
 * implement the bidirectional algorithm, so Hebrew and Arabic arrive reversed.
 * Browsers do this for us; an image generator does not.
 *
 * `toVisualOrder` reorders a line into the order it should be drawn. In a
 * right-to-left line (the default) the whole line is reversed, and each
 * embedded left-to-right run — Latin words, numbers, e-mail addresses, prices —
 * is put back the right way round. In a left-to-right line (`'ltr'`, an English
 * site) only the Hebrew or Arabic phrases inside it are reordered, in place.
 * Paired punctuation is mirrored, so "(שלום)" does not come out as ")שלום(".
 * Arabic is shaped first (`shapeArabic`).
 *
 * This is the useful subset of the Unicode algorithm, not the whole of it. It
 * is correct for the kind of text a page title contains.
 */

/**
 * A run that reads left-to-right even inside a Hebrew line. A number keeps its
 * thousands separators, a currency sign right before it and a percent sign
 * right after it: "₪1,200" and "20%" stay whole, as a browser draws them.
 */
const LTR_RUN = /(?:[₪$€£](?=[0-9]))?[A-Za-z0-9](?:[A-Za-z0-9@._+\-#&/:'%]|,(?=[0-9]))*(?:\s+[A-Za-z0-9@._+\-#&/:'](?:[A-Za-z0-9@._+\-#&/:'%]|,(?=[0-9]))*)*/g;

/** Hebrew and Arabic, presentation forms included. */
const RTL_CHAR = '\\u0590-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF';
const HAS_RTL = new RegExp(`[${RTL_CHAR}]`);
/** A right-to-left phrase inside a left-to-right line: it starts and ends with a Hebrew or Arabic letter. */
const RTL_PHRASE = new RegExp(`[${RTL_CHAR}](?:[${RTL_CHAR}0-9\\s.,:;!?'"״׳\\-\\u2013\\u2014()\\[\\]«»]*[${RTL_CHAR}])?`, 'g');

const MIRRORED: Record<string, string> = {
  '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{',
  '<': '>', '>': '<', '«': '»', '»': '«', '‹': '›', '›': '‹',
};

function reverseRtl(text: string): string {
  return [...text].reverse().map((char) => MIRRORED[char] ?? char).join('');
}

/** A right-to-left line in drawing order: reversed, with its left-to-right runs kept the right way round. */
function rtlLine(line: string): string {
  type Segment = { text: string; ltr: boolean };
  const segments: Segment[] = [];
  let cursor = 0;

  LTR_RUN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LTR_RUN.exec(line)) !== null) {
    if (match.index > cursor) segments.push({ text: line.slice(cursor, match.index), ltr: false });
    segments.push({ text: match[0], ltr: true });
    cursor = match.index + match[0].length;
  }
  if (cursor < line.length) segments.push({ text: line.slice(cursor), ltr: false });

  return segments
    .reverse()
    .map((segment) => (segment.ltr ? segment.text : reverseRtl(segment.text)))
    .join('');
}

export function toVisualOrder(line: string, direction: 'rtl' | 'ltr' = 'rtl'): string {
  if (!line) return line;
  const shaped = shapeArabic(line);
  // A line with no Hebrew or Arabic letter is already in visual order.
  if (!HAS_RTL.test(shaped)) return shaped;
  if (direction === 'rtl') return rtlLine(shaped);
  return shaped.replace(RTL_PHRASE, (phrase) => rtlLine(phrase));
}
