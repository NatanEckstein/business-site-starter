import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { deriveScale, darkBlockFor } from '@site/theme/ThemeStyle';
import { theme } from '@site/theme/tokens';
import { staticRoutes } from '@site/routes';
import { contentTypes } from '@site/content-types';
import { ICON_NAMES, isIconName } from '@site/components/Icon';

/**
 * Hebrew and RTL are a product requirement, not a stylistic preference. These
 * tests guard the mechanical parts of it — the parts a person reviewing a diff
 * will not notice, and a visitor on a phone certainly will.
 */

function sourceFiles(dir: string, extensions = ['.tsx', '.ts']): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, extensions));
    else if (extensions.some((ext) => entry.endsWith(ext))) out.push(full);
  }
  return out;
}

const siteFiles = sourceFiles('src/site').concat(sourceFiles('src/app'));
/**
 * The admin is Hebrew UI the owner works in daily, so it is held to the same
 * rule as the public site.
 */
const coreFiles = sourceFiles('src/core');

describe('RTL correctness', () => {
  /**
   * `ml-*`, `mr-*`, `pl-*`, `pr-*`, `left-*`, `right-*` and `text-left/right`
   * are direction-specific. In an RTL-first codebase they are almost always a
   * mistake; the logical equivalents (`ms/me`, `ps/pe`, `start/end`) mirror by
   * themselves.
   */
  const PHYSICAL = new RegExp(
    [
      '\\bm[lr]-',
      '\\bp[lr]-',
      '\\b(?:inset-)?(?:left|right)-\\d',
      '\\btext-(?:left|right)\\b',
      '\\bborder-[lr]-',
      // `rounded-l`/`rounded-r` but not `rounded-lg`.
      '\\brounded-[lr](?![a-z])',
    ].join('|'),
  );
  const COMMENT = /^\s*(\*|\/\/|\/\*)/;

  it('uses logical properties in every site, app and admin component', () => {
    const offenders: string[] = [];
    for (const file of [...siteFiles, ...coreFiles]) {
      const content = readFileSync(file, 'utf8');
      for (const [index, line] of content.split('\n').entries()) {
        if (COMMENT.test(line)) continue;
        // `rtl:`/`ltr:` prefixes are explicit, deliberate direction overrides.
        if (PHYSICAL.test(line) && !/rtl:|ltr:/.test(line)) {
          offenders.push(`${file}:${index + 1} → ${line.trim().slice(0, 90)}`);
        }
      }
    }
    expect(offenders, `physical direction utilities found:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('sets dir on the document from settings rather than hard-coding it', () => {
    const layout = readFileSync('src/app/layout.tsx', 'utf8');
    expect(layout).toContain('dir={direction}');
    expect(layout).toContain("settings.locale?.direction === 'ltr' ? 'ltr' : 'rtl'");
  });

  it('isolates Latin text and numbers inside Hebrew copy', () => {
    const css = readFileSync('src/styles/globals.css', 'utf8');
    expect(css).toContain('unicode-bidi: isolate');
    expect(css).toContain('unicode-bidi: plaintext');
    expect(css).toContain('.num');
  });

  it('marks phone numbers and e-mail addresses LTR where they are rendered', () => {
    const footer = readFileSync('src/site/sections/Footer.tsx', 'utf8');
    expect(footer).toMatch(/dir="ltr">\{contact\.phoneDisplay/);
    expect(footer).toMatch(/dir="ltr">\{contact\.email/);
  });

  it('mirrors directional icons automatically', () => {
    const icon = readFileSync('src/site/components/Icon.tsx', 'utf8');
    expect(icon).toContain('rtl:-scale-x-100');
    expect(icon).toContain("MIRRORED = new Set<IconName>(['arrow', 'chevron', 'external'])");
  });

  it('honours the reduced-motion preference', () => {
    expect(readFileSync('src/styles/globals.css', 'utf8')).toContain('prefers-reduced-motion: reduce');
  });
});

describe('accessibility basics', () => {
  it('provides a skip link to the main content', () => {
    const layout = readFileSync('src/app/(site)/layout.tsx', 'utf8');
    expect(layout).toContain('href="#main"');
    expect(layout).toContain('id="main"');
  });

  it('gives the mobile navigation a dialog role and an escape route', () => {
    const nav = readFileSync('src/site/sections/MobileNav.tsx', 'utf8');
    expect(nav).toContain('role="dialog"');
    expect(nav).toContain('aria-modal="true"');
    expect(nav).toContain("event.key === 'Escape'");
  });

  it('builds the FAQ on native details/summary', () => {
    expect(readFileSync('src/site/sections/FaqList.tsx', 'utf8')).toContain('<details');
  });

  it('links every form field to its error and help text', () => {
    const form = readFileSync('src/site/components/SiteForm.tsx', 'utf8');
    expect(form).toContain('aria-describedby');
    expect(form).toContain('aria-invalid');
    expect(form).toContain('role="alert"');
  });
});

describe('theme tokens', () => {
  it('derives a full ramp from a single brand colour', () => {
    const scale = deriveScale('#325b92');
    expect(scale[600]).toBe('50 91 146');
    // Lighter at the top, darker at the bottom — a usable ramp, not noise.
    const luminance = (rgb: string) => rgb.split(' ').map(Number).reduce((a, b) => a + b, 0);
    expect(luminance(scale[50]!)).toBeGreaterThan(luminance(scale[500]!));
    expect(luminance(scale[500]!)).toBeGreaterThan(luminance(scale[950]!));
  });

  it('keeps a Hebrew-capable font first in both stacks', () => {
    expect(theme.fonts.display).toMatch(/Heebo|Assistant|Arial Hebrew/);
    expect(theme.fonts.body).toMatch(/Heebo|Assistant|Arial Hebrew/);
  });

  it('bundles the webfonts locally so the site needs no third-party request', () => {
    const fonts = readFileSync('src/styles/fonts.css', 'utf8');
    expect(fonts).not.toContain('fonts.gstatic.com');
    expect(fonts).toContain("url('/fonts/");
    for (const file of ['assistant-hebrew.woff2', 'heebo-hebrew.woff2']) {
      expect(statSync(path.join('public/fonts', file)).size).toBeGreaterThan(1000);
    }
  });
});

describe('routes and icons stay in step with the content types', () => {
  it('lists a static route for every routable collection index', () => {
    for (const definition of contentTypes) {
      if (!definition.route?.pattern.includes('[slug]')) continue;
      const index = definition.route.pattern.split('/[slug]')[0] || '/';
      expect(staticRoutes, `${definition.name} has no index route registered`).toContain(index);
    }
  });

  it('points every content type at an icon that exists', () => {
    for (const definition of contentTypes) {
      if (!definition.icon) continue;
      expect(isIconName(definition.icon), `${definition.name} → ${definition.icon}`).toBe(true);
    }
    expect(ICON_NAMES.length).toBeGreaterThan(20);
  });

  it('renders a page file for every routable type', () => {
    for (const definition of contentTypes) {
      if (!definition.route) continue;
      const pattern = definition.route.pattern;
      const candidate = pattern === '/'
        ? 'src/app/(site)/page.tsx'
        : `src/app/(site)${pattern.replace('[slug]', '[slug]')}/page.tsx`;
      expect(() => statSync(candidate), `missing route file for ${definition.name}: ${candidate}`).not.toThrow();
    }
  });
});

/**
 * A dark palette is opt-in. Most business websites want one look, and a base
 * that ships a half-considered dark mode gives every client a second design to
 * check and nobody to check it. What the base owes is the mechanism: declare
 * `theme.dark` and the site follows the visitor's system preference, with
 * `data-theme` as an explicit override.
 */
describe('optional dark palette', () => {
  it('emits nothing at all when the theme declares no dark tokens', () => {
    expect(darkBlockFor(undefined)).toBe('');
    expect(darkBlockFor({})).toBe('');
  });

  it('follows the system preference and an explicit data-theme', () => {
    const css = darkBlockFor({ surface: '#101216', ink: '#eef1f5' });

    expect(css).toContain("@media (prefers-color-scheme:dark)");
    // An explicit light choice has to beat the system preference.
    expect(css).toContain(":root:not([data-theme='light'])");
    expect(css).toContain(":root[data-theme='dark']");
    // Browser furniture follows the page.
    expect(css).toContain('color-scheme:dark');
    expect(css).toContain('--c-surface:16 18 22');
  });

  it('overrides only the tokens the palette names', () => {
    const css = darkBlockFor({ ink: '#eef1f5' });
    expect(css).toContain('--c-ink:');
    expect(css).not.toContain('--c-surface:');
    expect(css).not.toContain('--c-line:');
  });

  it('re-derives the whole ramp from a dark brand anchor', () => {
    const css = darkBlockFor({ brand: '#6a93c7' });
    expect(css).toContain('--c-brand-600:');
    expect(css).toContain('--c-brand-50:');
  });

  it('is what the live site ships: light-only by default', () => {
    expect(theme.dark).toBeUndefined();
  });
});
