/**
 * DESIGN TOKENS — the visual DNA of this site.
 *
 * This file is part of the SITE layer: changing it restyles the whole website
 * and never touches the core. Every token is emitted as a CSS custom property
 * by `ThemeStyle` (src/site/theme/ThemeStyle.tsx) and consumed through Tailwind
 * utilities (`bg-brand-600`, `text-ink`, `rounded-card`, …), so a single edit
 * here propagates everywhere — including to admin-level brand overrides, which
 * recolor the live site at runtime with no rebuild.
 *
 * In short: pick a palette that belongs to the business, keep exactly one
 * accent, and let the neutrals carry most of the page. `npm run site:check`
 * measures every text/background pair listed in `./contrast.ts`.
 */

export interface ColorScale {
  50: string; 100: string; 200: string; 300: string; 400: string;
  500: string; 600: string; 700: string; 800: string; 900: string; 950: string;
}

export interface ThemeTokens {
  colors: {
    /** Primary brand ramp. 600 is the default interactive colour. */
    brand: ColorScale;
    /** A single supporting colour. Use sparingly — it marks what matters. */
    accent: ColorScale;
    /** Text and surface neutrals. */
    ink: string;
    inkSoft: string;
    inkMuted: string;
    inkInverse: string;
    surface: string;
    surfaceAlt: string;
    surfaceSunken: string;
    card: string;
    line: string;
    lineStrong: string;
    /** Feedback colours used by forms, the admin and status messaging. */
    success: string;
    warning: string;
    danger: string;
  };
  fonts: {
    /** Headings. Hebrew-capable. */
    display: string;
    /** Body copy. Hebrew-capable. */
    body: string;
    /** Numerals, code, technical labels. */
    mono: string;
    /**
     * The generated share image (`/og`, the picture WhatsApp and Facebook show
     * for a link): font files in `public/fonts`, by file name.
     *
     * - Each character is drawn from the first file in the list that has it,
     *   so files complement each other: a Hebrew font first, an Arabic one
     *   after it. Put the brand's own font first to give the image its look.
     * - TTF, OTF or WOFF, and static — a single weight, not a variable font.
     *   The renderer reads neither WOFF2 nor variable fonts. If the site's own
     *   webfont exists as such a file, name that same file here.
     * - Together they must cover every language the owner can choose in
     *   Site Settings. `npm run site:check` lists any character that is missing.
     * - Each file needs its licence in `public/fonts` (see LICENSE.txt there).
     */
    shareImage: string[];
  };
  radius: { sm: string; md: string; lg: string; card: string; pill: string };
  shadow: { sm: string; md: string; lg: string };
  /** Vertical rhythm for page sections; used by the `Section` primitive. */
  sectionSpacing: { tight: string; normal: string; loose: string };
  motion: { fast: string; normal: string; slow: string; ease: string };
  /** Maximum content width for prose-led layouts. */
  measure: { prose: string; container: string };
  /**
   * OPTIONAL DARK PALETTE.
   *
   * Leave it `undefined` and the site is light-only — which is the right
   * answer for most business websites, and the default here. Define it and the
   * site follows the visitor's system preference, with `data-theme="dark"` or
   * `data-theme="light"` on `<html>` as an explicit override if you build a
   * switch.
   *
   * Only name the tokens that actually change. Anything left out keeps its
   * light value, so a dark palette is usually the neutrals plus a lifted brand
   * step — not a second copy of the whole theme.
   *
   * Contrast is not optional in the dark: check text against its surface at
   * 4.5:1 the same way you would in the light.
   */
  dark?: DarkTokens;
}

/** The tokens a dark palette may override. Everything else stays as declared. */
export interface DarkTokens {
  /** A hex colour re-anchors the whole brand ramp for dark surfaces. */
  brand?: string;
  accent?: string;
  ink?: string;
  inkSoft?: string;
  inkMuted?: string;
  inkInverse?: string;
  surface?: string;
  surfaceAlt?: string;
  surfaceSunken?: string;
  card?: string;
  line?: string;
  lineStrong?: string;
  success?: string;
  warning?: string;
  danger?: string;
  shadow?: { sm: string; md: string; lg: string };
}

export const theme: ThemeTokens = {
  colors: {
    brand: {
      50: '#f2f6fb',
      100: '#e3ebf6',
      200: '#c6d7ec',
      300: '#9bb8dc',
      400: '#6a93c7',
      500: '#4574ae',
      600: '#325b92',
      700: '#2a4a76',
      800: '#264063',
      900: '#243854',
      950: '#182438',
    },
    accent: {
      50: '#fdf6ed',
      100: '#f8e6cd',
      200: '#f0ca97',
      300: '#e7a860',
      400: '#e08c3a',
      500: '#d8712a',
      600: '#bf5622',
      700: '#9e401f',
      800: '#80341f',
      900: '#692c1c',
      950: '#39140b',
    },
    ink: '#14181f',
    inkSoft: '#3d4652',
    // 5.2:1 on surfaceAlt and 4.8:1 on surfaceSunken: muted text is still text (WCAG AA, 4.5:1).
    inkMuted: '#5f6977',
    inkInverse: '#ffffff',
    surface: '#ffffff',
    surfaceAlt: '#f6f7f9',
    surfaceSunken: '#eceef2',
    card: '#ffffff',
    line: '#e2e5ea',
    lineStrong: '#c9cdd5',
    success: '#1f7a4d',
    warning: '#9a6200',
    danger: '#b42318',
  },
  fonts: {
    display: "'Heebo', 'Arial Hebrew', system-ui, sans-serif",
    body: "'Assistant', 'Arial Hebrew', system-ui, sans-serif",
    mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    // Heebo Bold draws Hebrew and Latin; Vazirmatn Bold draws Arabic, which Heebo does not have.
    shareImage: ['heebo-700.ttf', 'vazirmatn-700.ttf'],
  },
  radius: { sm: '4px', md: '8px', lg: '12px', card: '10px', pill: '999px' },
  shadow: {
    sm: '0 1px 2px rgba(20, 24, 31, 0.06)',
    md: '0 2px 8px rgba(20, 24, 31, 0.08)',
    lg: '0 12px 32px rgba(20, 24, 31, 0.10)',
  },
  sectionSpacing: { tight: '3rem', normal: '5rem', loose: '7.5rem' },
  motion: { fast: '120ms', normal: '220ms', slow: '420ms', ease: 'cubic-bezier(0.22, 0.61, 0.36, 1)' },
  measure: { prose: '68ch', container: '1140px' },
  // No dark palette by default. See `DarkTokens` above before adding one.
};

/** Token names that may be overridden at runtime from the admin (branding). */
export const RUNTIME_COLOR_OVERRIDES = ['brand', 'accent'] as const;
