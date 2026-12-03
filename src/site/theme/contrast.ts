import { contrastFindings, type ContrastFinding, type ContrastPair } from '@core/a11y/theme';
import { theme, type ThemeTokens } from './tokens';

/**
 * WHICH TOKEN COLOURS THIS SITE PUTS TOGETHER, AND WHAT EACH PAIR MUST REACH.
 *
 * Contrast is a property of pairs, and only the site knows its pairs: which
 * text sits on which surface, what colour a button's label is. This list is
 * the base template's; when a client design puts text on a new background —
 * white on the accent, ink on a brand tint — add the pair here, and
 * `npm run site:check` and the unit suite measure it from then on.
 *
 * 4.5:1 is WCAG AA for text; 3:1 is the floor for large text (24px, or 19px
 * bold) and for the boundary that identifies a control, such as an input's
 * border. Measured, never estimated.
 */
export function themeContrastPairs(tokens: ThemeTokens = theme): ContrastPair[] {
  const c = tokens.colors;
  const text = 4.5;
  const pairs: ContrastPair[] = [];

  for (const [surfaceName, surface] of [['surface', c.surface], ['surfaceAlt', c.surfaceAlt], ['surfaceSunken', c.surfaceSunken], ['card', c.card]] as const) {
    for (const [inkName, ink] of [['ink', c.ink], ['inkSoft', c.inkSoft], ['inkMuted', c.inkMuted]] as const) {
      pairs.push({ name: `${inkName} text on ${surfaceName}`, foreground: ink, background: surface, minimum: text });
    }
  }

  pairs.push(
    { name: 'link and kicker text (brand-700) on surface', foreground: c.brand[700], background: c.surface, minimum: text },
    { name: 'link text (brand-700) on surfaceAlt', foreground: c.brand[700], background: c.surfaceAlt, minimum: text },
    { name: 'brand-600 text on surface', foreground: c.brand[600], background: c.surface, minimum: text },
    { name: 'white button label on brand-600', foreground: '#ffffff', background: c.brand[600], minimum: text },
    { name: 'white button label on brand-700 (hover)', foreground: '#ffffff', background: c.brand[700], minimum: text },
    { name: 'inkInverse text on a brand-900 section', foreground: c.inkInverse, background: c.brand[900], minimum: text },
    { name: 'white label on the WhatsApp button (success)', foreground: '#ffffff', background: c.success, minimum: text },
    { name: 'white label on the preview banner (warning)', foreground: '#ffffff', background: c.warning, minimum: text },
    { name: 'error text (danger) on surface', foreground: c.danger, background: c.surface, minimum: text },
    { name: 'form field border (inkMuted) on surface', foreground: c.inkMuted, background: c.surface, minimum: 3 },
  );

  // A dark palette is checked the same way, with the values it overrides.
  const dark = tokens.dark;
  if (dark) {
    const d = {
      ink: dark.ink ?? c.ink, inkSoft: dark.inkSoft ?? c.inkSoft, inkMuted: dark.inkMuted ?? c.inkMuted,
      surface: dark.surface ?? c.surface, surfaceAlt: dark.surfaceAlt ?? c.surfaceAlt,
      surfaceSunken: dark.surfaceSunken ?? c.surfaceSunken, card: dark.card ?? c.card,
    };
    for (const [surfaceName, surface] of [['surface', d.surface], ['surfaceAlt', d.surfaceAlt], ['surfaceSunken', d.surfaceSunken], ['card', d.card]] as const) {
      for (const [inkName, ink] of [['ink', d.ink], ['inkSoft', d.inkSoft], ['inkMuted', d.inkMuted]] as const) {
        pairs.push({ name: `dark palette: ${inkName} text on ${surfaceName}`, foreground: ink, background: surface, minimum: text });
      }
    }
  }
  return pairs;
}

/** Every pair of this site's palette that falls short. Empty means the palette passes. */
export function themeContrastProblems(tokens: ThemeTokens = theme): ContrastFinding[] {
  return contrastFindings(themeContrastPairs(tokens));
}
