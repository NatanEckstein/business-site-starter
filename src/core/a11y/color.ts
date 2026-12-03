/**
 * COLOUR CONTRAST, MEASURED THE WAY WCAG MEASURES IT.
 *
 * Pure functions with no dependency, so the same arithmetic serves the
 * high-contrast palette (`theme.ts`), the toolbar's own colours, `site:check`
 * and the unit suite. Contrast is a number to compute, not a judgement to make
 * by eye: WCAG 2.x defines relative luminance on linearised sRGB and the ratio
 * as (L1 + 0.05) / (L2 + 0.05), and that is all this file does.
 */

export type Rgb = [number, number, number];

/** `#RGB` or `#RRGGBB` → channels, or null for anything else. */
export function parseHex(hex: string): Rgb | null {
  const value = hex.trim().replace(/^#/, '');
  if (!/^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)) return null;
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  const int = Number.parseInt(full, 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

export function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`;
}

/** Channels as the space-separated triple the design tokens use (`50 91 146`). */
export function rgbTriple(hex: string): string {
  const rgb = parseHex(hex);
  if (!rgb) throw new Error(`not a hex colour: ${hex}`);
  return rgb.join(' ');
}

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function relativeLuminance(hex: string): number {
  const rgb = parseHex(hex);
  if (!rgb) throw new Error(`not a hex colour: ${hex}`);
  const [r, g, b] = rgb.map(linear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours, 1 to 21. Order does not matter. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Linear mix in sRGB: 0 keeps `hex`, 1 is `target`. */
export function mixHex(hex: string, target: string, amount: number): string {
  const from = parseHex(hex);
  const to = parseHex(target);
  if (!from || !to) throw new Error(`not a hex colour: ${!from ? hex : target}`);
  return toHex(from.map((channel, index) => channel + (to[index]! - channel) * amount) as Rgb);
}

/**
 * The colour closest to `hex` that reaches `ratio` against `against`, moving
 * it towards black or white — whichever can get there — in small steps, so the
 * hue survives as far as it can. A colour that already passes is returned as
 * it is: the brand is never changed when it does not need to be.
 */
export function ensureContrast(hex: string, against: string, ratio: number): string {
  if (contrastRatio(hex, against) >= ratio) return toHex(parseHex(hex)!);
  const backgroundIsLight = relativeLuminance(against) > 0.18;
  const target = backgroundIsLight ? '#000000' : '#ffffff';
  for (let step = 1; step <= 100; step += 1) {
    const candidate = mixHex(hex, target, step / 100);
    if (contrastRatio(candidate, against) >= ratio) return candidate;
  }
  return target;
}
