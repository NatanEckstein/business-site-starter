import { NoncedStyle } from '@core/security/NoncedStyle';
import { ensureContrast } from '@core/a11y/color';
import { accessibilityThemeCss } from '@core/a11y/theme';
import { theme, type ColorScale, type DarkTokens } from './tokens';

/**
 * Emits the design tokens as CSS custom properties on :root.
 *
 * Tailwind's colour utilities resolve to these variables, so the entire visual
 * language comes from one place — and an admin-level brand colour can override
 * it at runtime without a rebuild.
 *
 * The same block carries the accessibility layer's token values: the high-
 * contrast palette derived from these colours, and the toolbar's accent
 * (`accessibilityThemeCss`, `@core/a11y/theme`). With no visitor preference
 * set they change nothing on the page.
 */

function hexToRgb(hex: string): string {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  const int = Number.parseInt(full, 16);
  return `${(int >> 16) & 255} ${(int >> 8) & 255} ${int & 255}`;
}

function mix(hex: string, target: [number, number, number], amount: number): string {
  const [r, g, b] = hexToRgb(hex).split(' ').map(Number) as [number, number, number];
  const blend = (channel: number, to: number) => Math.round(channel + (to - channel) * amount);
  return `${blend(r, target[0])} ${blend(g, target[1])} ${blend(b, target[2])}`;
}

/**
 * Build an 11-step ramp from a single brand colour, so an owner who picks one
 * colour in the admin still gets usable hovers, tints and borders.
 * The supplied colour anchors step 600.
 */
export function deriveScale(hex: string): Record<keyof ColorScale, string> {
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [16, 18, 22];
  return {
    50: mix(hex, white, 0.94),
    100: mix(hex, white, 0.86),
    200: mix(hex, white, 0.72),
    300: mix(hex, white, 0.54),
    400: mix(hex, white, 0.32),
    500: mix(hex, white, 0.14),
    600: hexToRgb(hex),
    700: mix(hex, black, 0.16),
    800: mix(hex, black, 0.3),
    900: mix(hex, black, 0.46),
    950: mix(hex, black, 0.68),
  };
}

function scaleVars(name: string, scale: ColorScale, override?: string): string {
  const values = override ? deriveScale(override) : null;
  const steps: Array<keyof ColorScale> = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
  return steps
    .map((step) => `--c-${name}-${step}:${values ? values[step] : hexToRgb(scale[step])};`)
    .join('');
}

export interface ThemeStyleProps {
  /** Runtime brand override from Site Settings. Empty string = use the token. */
  brandColor?: string;
  nonce?: string;
}

/**
 * The dark overrides, as a custom-property block.
 *
 * Only the tokens the palette actually names are emitted, so anything it leaves
 * out keeps the light value it inherits from `:root`. A brand or accent hex
 * re-derives its whole ramp, the same way a runtime brand override does.
 */
function darkVars(dark: DarkTokens): string {
  const parts: string[] = [];
  if (dark.brand) parts.push(scaleVars('brand', theme.colors.brand, dark.brand));
  if (dark.accent) parts.push(scaleVars('accent', theme.colors.accent, dark.accent));

  const simple: Array<[keyof DarkTokens, string]> = [
    ['ink', '--c-ink'], ['inkSoft', '--c-ink-soft'], ['inkMuted', '--c-ink-muted'],
    ['inkInverse', '--c-ink-inverse'], ['surface', '--c-surface'], ['surfaceAlt', '--c-surface-alt'],
    ['surfaceSunken', '--c-surface-sunken'], ['card', '--c-card'], ['line', '--c-line'],
    ['lineStrong', '--c-line-strong'], ['success', '--c-success'], ['warning', '--c-warning'],
    ['danger', '--c-danger'],
  ];
  for (const [key, variable] of simple) {
    const value = dark[key];
    if (typeof value === 'string') parts.push(`${variable}:${hexToRgb(value)};`);
  }

  if (dark.shadow) {
    parts.push(`--shadow-sm:${dark.shadow.sm};--shadow-md:${dark.shadow.md};--shadow-lg:${dark.shadow.lg};`);
  }
  return parts.join('');
}

/**
 * Wrap the dark block so it applies when the visitor's system asks for it, and
 * whenever `data-theme="dark"` is set explicitly. `:root:not([data-theme='light'])`
 * is what lets an explicit light choice win over the system preference.
 *
 * `color-scheme` comes along so the browser's own furniture — scrollbars, form
 * controls, the date picker — follows the page instead of staying stubbornly
 * light. It is emitted only when a dark palette exists, so a light-only site's
 * output is byte-for-byte what it was before.
 */
export function darkBlockFor(dark: DarkTokens | undefined): string {
  const vars = dark ? darkVars(dark) : '';
  if (!vars) return '';
  const body = `color-scheme:dark;${vars}`;
  return `@media (prefers-color-scheme:dark){:root:not([data-theme='light']){${body}}}`
    + `:root[data-theme='dark']{${body}}`;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * A brand colour chosen in Settings, made safe for what the site puts on it:
 * buttons carry white text on step 600, so a colour too pale for that is
 * darkened just enough to reach 4.5:1 (WCAG AA). The designer's own tokens are
 * held to the same line by the unit suite and `site:check` instead.
 */
export function readableBrandOverride(hex: string | undefined): string | undefined {
  return hex && HEX.test(hex) ? ensureContrast(hex, '#ffffff', 4.5) : undefined;
}

export function ThemeStyle({ brandColor, nonce }: ThemeStyleProps) {
  const c = theme.colors;
  const brand = readableBrandOverride(brandColor);
  const css = `:root{${[
    scaleVars('brand', c.brand, brand),
    scaleVars('accent', c.accent),
    `--c-ink:${hexToRgb(c.ink)};`,
    `--c-ink-soft:${hexToRgb(c.inkSoft)};`,
    `--c-ink-muted:${hexToRgb(c.inkMuted)};`,
    `--c-ink-inverse:${hexToRgb(c.inkInverse)};`,
    `--c-surface:${hexToRgb(c.surface)};`,
    `--c-surface-alt:${hexToRgb(c.surfaceAlt)};`,
    `--c-surface-sunken:${hexToRgb(c.surfaceSunken)};`,
    `--c-card:${hexToRgb(c.card)};`,
    `--c-line:${hexToRgb(c.line)};`,
    `--c-line-strong:${hexToRgb(c.lineStrong)};`,
    `--c-success:${hexToRgb(c.success)};`,
    `--c-warning:${hexToRgb(c.warning)};`,
    `--c-danger:${hexToRgb(c.danger)};`,
    `--font-display:${theme.fonts.display};`,
    `--font-body:${theme.fonts.body};`,
    `--font-mono:${theme.fonts.mono};`,
    `--radius-sm:${theme.radius.sm};--radius-md:${theme.radius.md};--radius-lg:${theme.radius.lg};`,
    `--radius-card:${theme.radius.card};--radius-pill:${theme.radius.pill};`,
    `--shadow-sm:${theme.shadow.sm};--shadow-md:${theme.shadow.md};--shadow-lg:${theme.shadow.lg};`,
    `--section-tight:${theme.sectionSpacing.tight};--section-normal:${theme.sectionSpacing.normal};--section-loose:${theme.sectionSpacing.loose};`,
    `--motion-fast:${theme.motion.fast};--motion-normal:${theme.motion.normal};--motion-slow:${theme.motion.slow};--motion-ease:${theme.motion.ease};`,
    `--measure-prose:${theme.measure.prose};--measure-container:${theme.measure.container};`,
  ].join('')}}${darkBlockFor(theme.dark)}${accessibilityThemeCss({
    brand: brand ?? c.brand[600],
    accent: c.accent[600],
    success: c.success,
    warning: c.warning,
    danger: c.danger,
    dark: Boolean(theme.dark && Object.keys(theme.dark).length),
  })}`;

  // `NoncedStyle`, not a bare <style nonce>: the CSP allows no other inline
  // style, and after a refresh the element must keep the document's nonce.
  return <NoncedStyle css={css} nonce={nonce} />;
}
