import { contrastRatio, ensureContrast, mixHex, rgbTriple } from './color';

/**
 * HIGH CONTRAST, DERIVED FROM THE SITE RATHER THAN PASTED OVER IT.
 *
 * The whole site draws its colours from design tokens (`--c-ink`,
 * `--c-brand-600`, …), so high contrast is a different set of token values,
 * not a filter: images keep their colours, layout is untouched, and the brand
 * stays recognisably the brand — darkened only as far as AAA contrast (7:1)
 * needs. It applies when the visitor turns it on in the toolbar
 * (`data-a11y-contrast` on `<html>`) and whenever their system asks for more
 * contrast (`prefers-contrast: more`), toolbar or not.
 *
 * A site with a dark palette gets a dark high-contrast variant on top, with
 * the same selectors the dark palette itself uses: the neutrals go to pure
 * black and white, and the brand and feedback colours stay as the dark palette
 * defines them — they also sit under white text there, which this file cannot
 * see, so they are the designer's to check.
 *
 * The toolbar's own colour (`--a11y-accent`) is the brand colour, darkened only
 * when white text on it would fall below 4.5:1 — a pale brand cannot make the
 * accessibility button itself unreadable.
 */

export interface AccessibilityThemeInput {
  /** The interactive brand colour in use (step 600, after any override from Settings). */
  brand: string;
  /** The accent colour in use (its step 600). */
  accent: string;
  success: string;
  warning: string;
  danger: string;
  /** The site declares a dark palette: emit the dark variant too. */
  dark?: boolean;
}

const WHITE = '#ffffff';
const BLACK = '#000000';
/** WCAG AAA for body text: what high contrast holds every text token to. */
export const HIGH_CONTRAST_RATIO = 7;
/** WCAG AA for body text: the floor for the toolbar's own button. */
export const TOOLBAR_CONTRAST_RATIO = 4.5;

/** Neutral tokens of the light high-contrast palette. Every text token is 7:1 or more on every surface. */
export const HIGH_CONTRAST_LIGHT: Readonly<Record<string, string>> = {
  ink: '#0a0c0f',
  inkSoft: '#1b1f25',
  inkMuted: '#2e343d',
  surface: '#ffffff',
  surfaceAlt: '#f3f4f6',
  surfaceSunken: '#e7e9ed',
  card: '#ffffff',
  line: '#5c6470',
  lineStrong: '#2e343d',
};

/** Neutral tokens of the dark high-contrast palette. */
export const HIGH_CONTRAST_DARK: Readonly<Record<string, string>> = {
  ink: '#ffffff',
  inkSoft: '#f2f4f7',
  inkMuted: '#d4d8de',
  surface: '#000000',
  surfaceAlt: '#0e1013',
  surfaceSunken: '#181b20',
  card: '#0e1013',
  line: '#9aa2ad',
  lineStrong: '#d4d8de',
};

const TOKEN_VARIABLE: Record<string, string> = {
  ink: '--c-ink', inkSoft: '--c-ink-soft', inkMuted: '--c-ink-muted', surface: '--c-surface',
  surfaceAlt: '--c-surface-alt', surfaceSunken: '--c-surface-sunken', card: '--c-card',
  line: '--c-line', lineStrong: '--c-line-strong', success: '--c-success', warning: '--c-warning',
  danger: '--c-danger',
};

/**
 * Steps 500–950 of a ramp re-anchored on a colour that reaches 7:1 on white.
 * Those are the steps used for text, links and filled buttons; the pale steps
 * (50–400) are tints behind dark text and keep the values the site gave them.
 */
export function highContrastRamp(hex: string): Record<number, string> {
  const anchor = ensureContrast(hex, WHITE, HIGH_CONTRAST_RATIO);
  return {
    500: anchor,
    600: anchor,
    700: mixHex(anchor, BLACK, 0.18),
    800: mixHex(anchor, BLACK, 0.32),
    900: mixHex(anchor, BLACK, 0.48),
    950: mixHex(anchor, BLACK, 0.66),
  };
}

/** The colour of the toolbar button and its selected states. */
export function toolbarAccent(brand: string, ratio = TOOLBAR_CONTRAST_RATIO): string {
  return ensureContrast(brand, WHITE, ratio);
}

function declarations(tokens: Record<string, string>): string {
  return Object.entries(tokens).map(([name, hex]) => `${TOKEN_VARIABLE[name]}:${rgbTriple(hex)};`).join('');
}

function rampDeclarations(name: string, ramp: Record<number, string>): string {
  return Object.entries(ramp).map(([step, hex]) => `--c-${name}-${step}:${rgbTriple(hex)};`).join('');
}

/** The light high-contrast token values, as one declaration block. */
export function highContrastLightBlock(input: AccessibilityThemeInput): string {
  return [
    declarations(HIGH_CONTRAST_LIGHT),
    declarations({
      success: ensureContrast(input.success, WHITE, HIGH_CONTRAST_RATIO),
      warning: ensureContrast(input.warning, WHITE, HIGH_CONTRAST_RATIO),
      danger: ensureContrast(input.danger, WHITE, HIGH_CONTRAST_RATIO),
    }),
    rampDeclarations('brand', highContrastRamp(input.brand)),
    rampDeclarations('accent', highContrastRamp(input.accent)),
    `--a11y-accent:${rgbTriple(toolbarAccent(input.brand, HIGH_CONTRAST_RATIO))};`,
  ].join('');
}

/**
 * Everything the accessibility layer adds to the design tokens: the toolbar's
 * colours, and high contrast for the toolbar switch and the system preference.
 * Appended to the site's own token block, after it, so equal selectors win.
 */
export function accessibilityThemeCss(input: AccessibilityThemeInput): string {
  const light = highContrastLightBlock(input);
  const css = [
    `:root{--a11y-accent:${rgbTriple(toolbarAccent(input.brand))};--a11y-on-accent:255 255 255;}`,
    `:root[data-a11y-contrast]{${light}}`,
    `@media (prefers-contrast:more){:root{${light}}}`,
  ];
  if (input.dark) {
    const dark = declarations(HIGH_CONTRAST_DARK);
    css.push(
      `@media (prefers-color-scheme:dark){:root[data-a11y-contrast]:not([data-theme='light']){${dark}}}`,
      `@media (prefers-color-scheme:dark) and (prefers-contrast:more){:root:not([data-theme='light']){${dark}}}`,
      `:root[data-theme='dark'][data-a11y-contrast]{${dark}}`,
      `@media (prefers-contrast:more){:root[data-theme='dark']{${dark}}}`,
    );
  }
  return css.join('');
}

/** Two token colours a page puts together, and the ratio WCAG asks of them. */
export interface ContrastPair {
  /** What the pair is, in plain words, for the failure message. */
  name: string;
  foreground: string;
  background: string;
  minimum: number;
}

export interface ContrastFinding extends ContrastPair {
  ratio: number;
}

/** The pairs among `pairs` that fall short, with the ratio each one reached. */
export function contrastFindings(pairs: ContrastPair[]): ContrastFinding[] {
  return pairs
    .map((pair) => ({ ...pair, ratio: contrastRatio(pair.foreground, pair.background) }))
    .filter((pair) => pair.ratio + 1e-9 < pair.minimum);
}
