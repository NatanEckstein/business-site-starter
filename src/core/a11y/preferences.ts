/**
 * THE VISITOR'S DISPLAY PREFERENCES — one model behind every copy of the
 * accessibility toolbar.
 *
 * A preference is stored in the visitor's browser (`localStorage`, nothing
 * reaches the server) and expressed as attributes on `<html>`:
 *
 *   data-a11y-text="2"     text size step (see TEXT_SCALE); absent at 100%
 *   data-a11y-contrast     high-contrast palette
 *   data-a11y-links        links underlined and outlined
 *   data-a11y-motion       animation and transitions stopped
 *   data-a11y-spacing      wider line, letter and word spacing
 *   data-a11y-font         a plain, highly legible font
 *
 * Everything visual is CSS keyed on those attributes (`a11y.css`, and the
 * palette in `theme.ts`), so the three places that set them — the React
 * toolbar on the live site, the export's `site.js`, and `A11Y_BOOT_SCRIPT`
 * before first paint — only have to agree on this file. They do: the boot
 * script is generated from these constants, and the unit suite runs it against
 * `preferenceAttributes` for every kind of stored value.
 *
 * Pure and isomorphic: no DOM, no React.
 */

export const A11Y_STORAGE_KEY = 'site.a11y.v1';
/** Dispatched on `window` whenever the preferences change in this tab. */
export const A11Y_CHANGE_EVENT = 'site:a11y';
export const A11Y_ATTRIBUTE_PREFIX = 'data-a11y-';

/**
 * Text size steps, as a percentage of the visitor's own browser font size —
 * never pixels, so a visitor who already enlarged text in their browser keeps
 * that enlargement and gets more on top. Step 0 is the site as designed.
 */
export const TEXT_SCALE: Readonly<Record<string, number>> = {
  '-1': 90, '0': 100, '1': 115, '2': 130, '3': 150, '4': 175, '5': 200,
};
export const TEXT_LEVEL_MIN = -1;
export const TEXT_LEVEL_MAX = 5;

export const A11Y_TOGGLES = ['contrast', 'links', 'motion', 'spacing', 'font'] as const;
export type A11yToggle = (typeof A11Y_TOGGLES)[number];

export interface A11yPreferences {
  /** TEXT_LEVEL_MIN…TEXT_LEVEL_MAX; 0 is the size the site was designed at. */
  text: number;
  contrast: boolean;
  links: boolean;
  motion: boolean;
  spacing: boolean;
  font: boolean;
}

export const DEFAULT_PREFERENCES: Readonly<A11yPreferences> = Object.freeze({
  text: 0, contrast: false, links: false, motion: false, spacing: false, font: false,
});

/** What the panel shows for each switch. Hebrew, for the visitor. */
export interface A11yFeature {
  key: A11yToggle;
  label: string;
  /** Read by screen readers with the switch, and listed on the statement page. */
  description: string;
}

export const A11Y_FEATURES: readonly A11yFeature[] = [
  { key: 'contrast', label: 'ניגודיות גבוהה', description: 'טקסט, קווים וכפתורים בצבעים כהים וברורים יותר.' },
  { key: 'links', label: 'הדגשת קישורים', description: 'קו תחתון ומסגרת סביב כל קישור.' },
  { key: 'motion', label: 'עצירת אנימציות', description: 'עצירת תנועה, מעברים, הבהובים וסרטונים שמתנגנים מעצמם.' },
  { key: 'spacing', label: 'ריווח טקסט', description: 'מרווח גדול יותר בין שורות, אותיות ומילים.' },
  { key: 'font', label: 'גופן קריא', description: 'גופן פשוט וברור במקום גופני העיצוב.' },
];

/** The text-size step as a percentage (`130`). Unknown steps read as 100. */
export function textPercent(level: number): number {
  return TEXT_SCALE[String(level)] ?? 100;
}

function isTextLevel(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= TEXT_LEVEL_MIN && value <= TEXT_LEVEL_MAX;
}

/**
 * Whatever was stored, as a valid set of preferences. Storage is written by
 * this site but readable and writable by anything running on the origin, so a
 * value is trusted only as far as it matches: unknown keys are dropped, a
 * switch is on only when it is literally `true`, a text step outside the range
 * is the default.
 */
export function normalizePreferences(value: unknown): A11yPreferences {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const out: A11yPreferences = { ...DEFAULT_PREFERENCES };
  if (isTextLevel(source.text)) out.text = source.text;
  for (const key of A11Y_TOGGLES) out[key] = source[key] === true;
  return out;
}

/** The stored string → preferences. Missing, corrupt or foreign values are the defaults. */
export function readPreferences(raw: string | null | undefined): A11yPreferences {
  if (!raw) return { ...DEFAULT_PREFERENCES };
  try {
    return normalizePreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/** Only what differs from the defaults is stored. `null` means: remove the key. */
export function serializePreferences(preferences: A11yPreferences): string | null {
  const clean = normalizePreferences(preferences);
  const stored: Record<string, number | boolean> = {};
  if (clean.text !== 0) stored.text = clean.text;
  for (const key of A11Y_TOGGLES) if (clean[key]) stored[key] = true;
  return Object.keys(stored).length ? JSON.stringify(stored) : null;
}

export function isDefaultPreferences(preferences: A11yPreferences): boolean {
  return serializePreferences(preferences) === null;
}

export function samePreferences(a: A11yPreferences, b: A11yPreferences): boolean {
  return serializePreferences(a) === serializePreferences(b);
}

/**
 * The attributes `<html>` carries for these preferences. Every known attribute
 * is listed, with `null` for "remove", so applying the result also clears
 * whatever an earlier set left behind.
 */
export function preferenceAttributes(preferences: A11yPreferences): Record<string, string | null> {
  const clean = normalizePreferences(preferences);
  const attributes: Record<string, string | null> = {
    [`${A11Y_ATTRIBUTE_PREFIX}text`]: clean.text === 0 ? null : String(clean.text),
  };
  for (const key of A11Y_TOGGLES) attributes[`${A11Y_ATTRIBUTE_PREFIX}${key}`] = clean[key] ? '' : null;
  return attributes;
}

/** A step up or down, kept inside the range. */
export function stepText(preferences: A11yPreferences, delta: number): A11yPreferences {
  const next = Math.min(TEXT_LEVEL_MAX, Math.max(TEXT_LEVEL_MIN, preferences.text + Math.sign(delta)));
  return { ...preferences, text: next };
}

/**
 * Runs inline at the very top of `<body>`, before anything is painted, so a
 * visitor who enlarged the text or chose high contrast never sees the page
 * flash at the default first — on every page load. It only ever adds
 * attributes; the toolbar takes over from there.
 *
 * ES5, generated from the constants above so it cannot drift from them, and
 * wrapped so that blocked storage or a corrupt value simply means "defaults".
 */
export const A11Y_BOOT_SCRIPT = [
  '(function(){try{',
  `var v=JSON.parse(window.localStorage.getItem(${JSON.stringify(A11Y_STORAGE_KEY)})||"null");`,
  'if(!v||typeof v!=="object"||v instanceof Array)return;',
  'var d=document.documentElement,t=v.text;',
  `if(typeof t==="number"&&t%1===0&&t>=${TEXT_LEVEL_MIN}&&t<=${TEXT_LEVEL_MAX}&&t!==0)d.setAttribute(${JSON.stringify(`${A11Y_ATTRIBUTE_PREFIX}text`)},String(t));`,
  `for(var k=${JSON.stringify(A11Y_TOGGLES)},i=0;i<k.length;i++)if(v[k[i]]===true)d.setAttribute(${JSON.stringify(A11Y_ATTRIBUTE_PREFIX)}+k[i],"");`,
  '}catch(e){}})();',
].join('');
