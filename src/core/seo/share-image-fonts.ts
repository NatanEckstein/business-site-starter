import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { settingsGroups, siteSettingsDefaults } from '@site/settings';
import { toVisualOrder } from './og-text';

/**
 * THE SHARE IMAGE'S FONTS — which files `/og` draws with, and whether they can.
 *
 * The site chooses the files (`theme.fonts.shareImage` in
 * `src/site/theme/tokens.ts`); the engine reads them, checks them and hands
 * them to the renderer. Nothing here names a font.
 *
 * The renderer (Satori, inside `next/og`) is stricter than a browser:
 *
 * - It reads TTF, OTF and WOFF. A WOFF2 file stops it.
 * - It cannot read a variable font: the whole image fails, not just the text.
 * - Each character is drawn from the first file that has it, so files can
 *   complement each other — a Hebrew font and an Arabic one, say.
 * - A character no file has is fetched from Google Fonts while the image is
 *   drawn. That is a third-party request on the image's critical path, in a
 *   typeface nobody chose, and some characters are not found at all and come
 *   out as empty boxes. The characters a site's languages need are therefore
 *   checked here, ahead of time, against the files themselves.
 *
 * `npm run site:check` and the test suite call `shareImageFontProblems`; the
 * route calls `loadShareImageFonts`.
 */

/**
 * Where the files live, relative to the project root. They are named in the
 * theme by file name only. Keep this a literal: `next build` follows
 * `path.join(process.cwd(), SHARE_IMAGE_FONT_DIR, file)` and ships the whole
 * directory with the `/og` function, which is how a deployment gets the files
 * the theme names (checked in `.next/server/app/og/route.js.nft.json`).
 */
export const SHARE_IMAGE_FONT_DIR = path.join('public', 'fonts');

/** Where a site developer changes the list. Every message points here. */
const WHERE = 'theme.fonts.shareImage ב-src/site/theme/tokens.ts';

// ── Reading a font file ─────────────────────────────────────────────────────

export type FontFormat = 'truetype' | 'opentype' | 'woff' | 'woff2' | 'collection' | 'unknown';

export interface FontFacts {
  format: FontFormat;
  /** Has an `fvar` table: a variable font. */
  variable: boolean;
  /** Characters the font maps to a glyph. Empty for a format this module does not read. */
  codePoints: Set<number>;
}

/** Format, variability and character map of a TTF, OTF or WOFF file, read from its bytes. */
export function inspectFont(bytes: Uint8Array): FontFacts {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const none: FontFacts = { format: 'unknown', variable: false, codePoints: new Set() };
  if (data.length < 12) return none;

  const signature = data.toString('latin1', 0, 4);
  const tables = new Map<string, Buffer>();
  let format: FontFormat;

  if (signature === 'wOF2') return { ...none, format: 'woff2' };
  if (signature === 'ttcf') return { ...none, format: 'collection' };
  if (signature === 'wOFF') {
    format = 'woff';
    const count = data.readUInt16BE(12);
    for (let i = 0; i < count; i++) {
      const at = 44 + i * 20;
      const [offset, stored, original] = [data.readUInt32BE(at + 4), data.readUInt32BE(at + 8), data.readUInt32BE(at + 12)];
      const raw = data.subarray(offset, offset + stored);
      tables.set(data.toString('latin1', at, at + 4), stored < original ? inflateSync(raw) : raw);
    }
  } else if (data.readUInt32BE(0) === 0x00010000 || signature === 'true' || signature === 'OTTO') {
    format = signature === 'OTTO' ? 'opentype' : 'truetype';
    const count = data.readUInt16BE(4);
    for (let i = 0; i < count; i++) {
      const at = 12 + i * 16;
      const offset = data.readUInt32BE(at + 8);
      tables.set(data.toString('latin1', at, at + 4), data.subarray(offset, offset + data.readUInt32BE(at + 12)));
    }
  } else {
    return none;
  }

  return { format, variable: tables.has('fvar'), codePoints: cmapCodePoints(tables.get('cmap')) };
}

/** Every character a Unicode `cmap` subtable (format 4 or 12) maps to a real glyph. */
function cmapCodePoints(cmap: Buffer | undefined): Set<number> {
  const mapped = new Set<number>();
  if (!cmap) return mapped;
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const [platform, encoding] = [cmap.readUInt16BE(4 + i * 8), cmap.readUInt16BE(6 + i * 8)];
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const table = cmap.subarray(cmap.readUInt32BE(8 + i * 8));
    const kind = table.readUInt16BE(0);

    if (kind === 12) {
      for (let g = 0; g < table.readUInt32BE(12); g++) {
        const at = 16 + g * 12;
        const [first, last, glyph] = [table.readUInt32BE(at), table.readUInt32BE(at + 4), table.readUInt32BE(at + 8)];
        for (let code = first; code <= last; code++) if (glyph + code - first !== 0) mapped.add(code);
      }
    } else if (kind === 4) {
      const segments = table.readUInt16BE(6) / 2;
      const ends = 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const rangeOffsets = deltas + segments * 2;
      for (let s = 0; s < segments; s++) {
        const [start, end] = [table.readUInt16BE(starts + s * 2), table.readUInt16BE(ends + s * 2)];
        const delta = table.readInt16BE(deltas + s * 2);
        const rangeOffset = table.readUInt16BE(rangeOffsets + s * 2);
        for (let code = start; code <= end && code !== 0xffff; code++) {
          let glyph = code;
          if (rangeOffset !== 0) {
            glyph = table.readUInt16BE(rangeOffsets + s * 2 + rangeOffset + (code - start) * 2);
            if (glyph === 0) continue;
          }
          if (((glyph + delta) & 0xffff) !== 0) mapped.add(code);
        }
      }
    }
  }
  return mapped;
}

// ── What the files must cover ───────────────────────────────────────────────

/** Characters every share image can contain: digits, everyday punctuation, and the "…" a shortened title ends with. */
const COMMON = ' 0123456789.,:;!?-\'"()&%/+@#…';

/**
 * The languages the engine knows how to check, by primary language subtag.
 * `sample` holds the characters a title in that language is made of; it goes
 * through the same shaping and reordering as a real title, so what is checked
 * is what is drawn (an Arabic letter in each of its forms, mirrored brackets).
 */
export const SHARE_IMAGE_LANGUAGES: Record<string, { name: string; direction: 'rtl' | 'ltr'; sample: string }> = {
  he: { name: 'עברית', direction: 'rtl', sample: `אבגדהוזחטיכךלמםנןסעפףצץקרשת${COMMON}` },
  en: { name: 'אנגלית', direction: 'ltr', sample: `ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz${COMMON}` },
  ar: {
    name: 'ערבית',
    direction: 'rtl',
    // Each letter alone, between two joining letters, first and last; lam-alef in both its forms.
    sample: [...'ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىي'].map((l) => `${l} ب${l}ب ${l}ب ب${l}`).join(' ')
      + ` لا لأ لإ لآ بلا بلأ بلإ بلآ ،؛؟${COMMON}`,
  },
};

/** The language codes the owner can choose for this site in Site Settings, the default first. */
export function offeredLanguages(): string[] {
  const field = settingsGroups.find((group) => group.key === 'locale')?.fields.find((f) => f.name === 'language');
  const options = field?.kind === 'select' ? field.options.map((option) => String(option.value)) : [];
  return [...new Set([siteSettingsDefaults.locale.language, ...options].filter(Boolean))];
}

const primary = (language: string) => language.split('-')[0]!.toLowerCase();
const label = (code: number) => `${String.fromCodePoint(code)} (U+${code.toString(16).toUpperCase().padStart(4, '0')})`;

/** A readable list of missing characters: the first few, a count of the rest, and what Arabic ones mean. */
function listCharacters(codes: number[]): string {
  const shown = codes.slice(0, 12).map(label).join(', ');
  const more = codes.length > 12 ? ` ועוד ${codes.length - 12}` : '';
  const forms = codes.some((code) => code >= 0xfb50)
    ? ' (התווים מ-U+FB50 ומעלה הם צורות האותיות הערביות בתחילת מילה, באמצעה ובסופה. גופן ערבי לתמונת השיתוף צריך לכלול את Arabic Presentation Forms.)'
    : '';
  return `${shown}${more}${forms}`;
}

/** The characters `text` is drawn with, after shaping and reordering. */
export function drawnCharacters(text: string, direction: 'rtl' | 'ltr'): Set<number> {
  const drawn = new Set<number>();
  for (const char of toVisualOrder(text, direction)) drawn.add(char.codePointAt(0)!);
  return drawn;
}

// ── Checking a list of files ────────────────────────────────────────────────

export interface ShareImageFontProblem {
  kind: 'none' | 'name' | 'missing' | 'format' | 'variable' | 'language' | 'text';
  file?: string;
  language?: string;
  /** For `language` and `text`: the characters no file has. */
  missing?: number[];
  /** What is wrong and how to fix it, in Hebrew, without touching the engine. */
  message: string;
}

export interface ShareImageFontCheck {
  problems: ShareImageFontProblem[];
  /** Things the check could not decide, for a person to look at. Not failures. */
  notes: string[];
}

export interface ShareImageFontFile {
  file: string;
  data: Buffer;
  facts: FontFacts;
}

/** A declared file read and identified, or the reason it cannot be used. */
export function readShareImageFont(file: string, root = process.cwd()): ShareImageFontFile | ShareImageFontProblem {
  if (!/^[\w.-]+$/.test(file) || file.startsWith('.')) {
    return { kind: 'name', file, message: `"${file}" ב-${WHERE} אינו שם קובץ. כתוב רק את שם הקובץ שבתיקייה public/fonts, למשל "heebo-700.ttf".` };
  }
  let data: Buffer;
  try {
    data = readFileSync(path.join(root, SHARE_IMAGE_FONT_DIR, file));
  } catch {
    return { kind: 'missing', file, message: `הקובץ public/fonts/${file}, שמופיע ב-${WHERE}, לא נמצא. הוסף אותו לתיקייה, או הסר אותו מהרשימה.` };
  }
  const facts = inspectFont(data);
  if (facts.format === 'woff2' || facts.format === 'collection' || facts.format === 'unknown') {
    const what = facts.format === 'woff2' ? 'קובץ WOFF2' : facts.format === 'collection' ? 'אוסף גופנים (TTC)' : 'קובץ שאינו גופן מוכר';
    return {
      kind: 'format', file,
      message: `public/fonts/${file} הוא ${what}, ומחולל תמונת השיתוף קורא רק TTF, OTF או WOFF. אם יש לגופן קובץ כזה (אפשר גם את אותו קובץ שהאתר טוען ב-fonts.css), כתוב אותו ב-${WHERE}.`,
    };
  }
  if (facts.variable) {
    return {
      kind: 'variable', file,
      message: `public/fonts/${file} הוא גופן משתנה (variable font). מחולל תמונת השיתוף לא קורא גופנים משתנים, והתמונה כולה נכשלת. השתמש בקובץ סטטי של הגופן במשקל הרצוי (למשל Bold, 700; רוב הגופנים מפורסמים גם כך), וכתוב אותו ב-${WHERE}.`,
    };
  }
  return { file, data, facts };
}

/**
 * Everything wrong with a list of share-image fonts: files that cannot be read,
 * and characters the share image will draw that no file has — for each
 * language the owner can choose, and for each text given (the site's default
 * business name and titles, or real content in a test).
 *
 * A character only counts if something draws it: niqqud, the shekel sign or a
 * dash are not demanded of a font unless a text uses them.
 */
export function shareImageFontProblems(options: {
  files: readonly string[];
  languages: readonly string[];
  texts?: ReadonlyArray<{ label: string; text: string; direction: 'rtl' | 'ltr' }>;
  root?: string;
}): ShareImageFontCheck {
  const problems: ShareImageFontProblem[] = [];
  const notes: string[] = [];

  if (options.files.length === 0) {
    problems.push({ kind: 'none', message: `לא הוגדר אף גופן לתמונת השיתוף. כתוב ב-${WHERE} לפחות קובץ אחד מ-public/fonts.` });
    return { problems, notes };
  }

  const covered = new Set<number>();
  for (const file of options.files) {
    const read = readShareImageFont(file, options.root);
    if ('message' in read) problems.push(read);
    else for (const code of read.facts.codePoints) covered.add(code);
  }
  // A file that cannot be read says nothing about coverage; report that first.
  if (problems.length) return { problems, notes };

  const uncovered = (drawn: Set<number>) => [...drawn].filter((code) => !covered.has(code) && code !== 0x20).sort((a, b) => a - b);

  for (const language of new Set(options.languages.map(primary))) {
    const known = SHARE_IMAGE_LANGUAGES[language];
    if (!known) {
      notes.push(`אין לבדיקה רשימת תווים לשפה "${language}". ודא בעצמך שהגופנים ב-${WHERE} כוללים את האותיות שלה.`);
      continue;
    }
    const missing = uncovered(drawnCharacters(known.sample, known.direction));
    if (missing.length) {
      problems.push({
        kind: 'language', language, missing,
        message: `האתר יכול לפעול ב${known.name}, ואף גופן ב-${WHERE} לא כולל את התווים שתמונת השיתוף תצייר בה: ${listCharacters(missing)}. הוסף לרשימה קובץ שכולל אותם (כל תו נלקח מהקובץ הראשון ברשימה שיש בו אותו), או הסר את השפה מהאפשרויות של "שפת האתר" ב-src/site/settings.ts אם האתר לא יוצע בה.`,
      });
    }
  }

  for (const { label: name, text, direction } of options.texts ?? []) {
    const missing = uncovered(drawnCharacters(text, direction));
    if (missing.length) {
      problems.push({
        kind: 'text', missing,
        message: `${name} ("${text}") כולל תווים שאין בשום גופן ב-${WHERE}: ${listCharacters(missing)}. הוסף לרשימה קובץ שכולל אותם, או שנה את הטקסט.`,
      });
    }
  }

  return { problems, notes };
}

// ── Loading for the renderer ────────────────────────────────────────────────

export interface LoadedShareImageFonts {
  /** In declared order, each under its own name: the renderer merges files that share a family name. */
  fonts: Array<{ name: string; data: Buffer; weight: 400; style: 'normal' }>;
  /** The `fontFamily` to draw with. */
  family: string;
  /** The characters in `texts` that no file has, which the renderer would go and fetch. */
  uncovered(texts: ReadonlyArray<{ text: string; direction: 'rtl' | 'ltr' }>): string[];
}

const loading = new Map<string, Promise<LoadedShareImageFonts>>();

/**
 * The declared files, read once per process. A file that cannot be used is an
 * error naming the file and the fix: the image would fail or draw the wrong
 * typeface, and the route turns this into a 500 in the server log, where the
 * developer looks.
 */
export function loadShareImageFonts(files: readonly string[], root = process.cwd()): Promise<LoadedShareImageFonts> {
  const key = `${root}\n${files.join('\n')}`;
  let pending = loading.get(key);
  if (!pending) {
    pending = Promise.resolve().then(() => {
      if (files.length === 0) throw new Error(`[og] לא הוגדר אף גופן לתמונת השיתוף. כתוב ב-${WHERE} לפחות קובץ אחד מ-public/fonts.`);
      const read = files.map((file) => readShareImageFont(file, root));
      const failures = read.filter((entry): entry is ShareImageFontProblem => 'message' in entry);
      if (failures.length) throw new Error(failures.map((failure) => `[og] ${failure.message}`).join('\n'));

      const usable = read as ShareImageFontFile[];
      const covered = new Set(usable.flatMap((entry) => [...entry.facts.codePoints]));
      const fonts = usable.map((entry, index) => ({ name: `share-image-${index}`, data: entry.data, weight: 400 as const, style: 'normal' as const }));
      return {
        fonts,
        family: fonts.map((font) => font.name).join(', '),
        uncovered: (texts) => {
          const missing = new Set<string>();
          for (const { text, direction } of texts) {
            for (const code of drawnCharacters(text, direction)) {
              if (!covered.has(code) && !/\s/.test(String.fromCodePoint(code))) missing.add(String.fromCodePoint(code));
            }
          }
          return [...missing];
        },
      };
    });
    // A failed load is retried on the next request, so fixing the file needs no restart.
    pending.catch(() => loading.delete(key));
    loading.set(key, pending);
  }
  return pending;
}
