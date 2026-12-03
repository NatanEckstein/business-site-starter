import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  A11Y_BOOT_SCRIPT, A11Y_FEATURES, A11Y_STORAGE_KEY, A11Y_TOGGLES, DEFAULT_PREFERENCES, TEXT_LEVEL_MAX, TEXT_LEVEL_MIN,
  TEXT_SCALE, isDefaultPreferences, normalizePreferences, preferenceAttributes, readPreferences, serializePreferences,
  stepText, textPercent,
} from '@core/a11y/preferences';
import { contrastRatio, ensureContrast, parseHex, relativeLuminance } from '@core/a11y/color';
import {
  HIGH_CONTRAST_DARK, HIGH_CONTRAST_LIGHT, accessibilityThemeCss, contrastFindings, highContrastRamp, toolbarAccent,
} from '@core/a11y/theme';
import { themeContrastPairs, themeContrastProblems } from '@site/theme/contrast';
import { readableBrandOverride } from '@site/theme/ThemeStyle';
import { theme } from '@site/theme/tokens';
import { settingsGroups, siteSettingsDefaults, type SiteSettings } from '@site/settings';
import { objectSchema } from '@core/content/schema';
import {
  builtInMeasures, formatStatementDate, performedChecks, statementContact, statementStatus, toolbarDescription,
} from '@site/accessibility-statement';
import { accessibilitySide } from '@site/components/FloatingControls';

/**
 * THE ACCESSIBILITY LAYER'S GUARANTEES.
 *
 * The parts a browser test would only catch by luck: that a stored value
 * cannot become an attribute nobody intended, that the pre-paint script and
 * the toolbar agree on every input, that high contrast really is high, that
 * the statement never claims a check nobody made. The behaviour in a real
 * browser — keyboard, focus, axe, every viewport — is
 * `tests/e2e/accessibility.spec.ts`.
 */

// ── The preference model ────────────────────────────────────────────────────

describe('visitor preferences', () => {
  it('reads anything stored as a valid set of preferences', () => {
    expect(readPreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences('')).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences('not json')).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences('[1,2]')).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences('"text"')).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences('{"text":2,"contrast":true}')).toEqual({ ...DEFAULT_PREFERENCES, text: 2, contrast: true });
  });

  it('turns a switch on only for a literal true, and keeps the text step in range', () => {
    expect(normalizePreferences({ contrast: 'true', links: 1, motion: true })).toEqual({ ...DEFAULT_PREFERENCES, motion: true });
    for (const text of [TEXT_LEVEL_MAX + 1, TEXT_LEVEL_MIN - 1, 1.5, '2', NaN, Infinity, null]) {
      expect(normalizePreferences({ text }).text, String(text)).toBe(0);
    }
    expect(normalizePreferences({ text: TEXT_LEVEL_MAX }).text).toBe(TEXT_LEVEL_MAX);
    // Unknown keys never survive into the model.
    expect(Object.keys(normalizePreferences({ text: 1, evil: true, __proto__: { contrast: true } })).sort())
      .toEqual(['text', ...A11Y_TOGGLES].sort());
  });

  it('stores only what differs from the defaults, and nothing at all for the defaults', () => {
    expect(serializePreferences(DEFAULT_PREFERENCES)).toBeNull();
    expect(serializePreferences({ ...DEFAULT_PREFERENCES, text: -1, font: true })).toBe('{"text":-1,"font":true}');
    expect(isDefaultPreferences(readPreferences(serializePreferences({ ...DEFAULT_PREFERENCES })))).toBe(true);
  });

  it('lists every attribute, so applying a set also clears the previous one', () => {
    const attributes = preferenceAttributes({ ...DEFAULT_PREFERENCES, text: 3, links: true });
    expect(attributes).toEqual({
      'data-a11y-text': '3', 'data-a11y-contrast': null, 'data-a11y-links': '', 'data-a11y-motion': null,
      'data-a11y-spacing': null, 'data-a11y-font': null,
    });
    expect(Object.values(preferenceAttributes(DEFAULT_PREFERENCES)).every((value) => value === null)).toBe(true);
  });

  it('steps text size one level at a time and stops at both ends', () => {
    let preferences = { ...DEFAULT_PREFERENCES };
    for (let i = 0; i < 20; i += 1) preferences = stepText(preferences, 1);
    expect(preferences.text).toBe(TEXT_LEVEL_MAX);
    for (let i = 0; i < 20; i += 1) preferences = stepText(preferences, -5);
    expect(preferences.text).toBe(TEXT_LEVEL_MIN);
    expect(textPercent(0)).toBe(100);
    expect(textPercent(TEXT_LEVEL_MAX)).toBe(200);
  });

  it('describes every switch, in Hebrew', () => {
    expect(A11Y_FEATURES.map((feature) => feature.key).sort()).toEqual([...A11Y_TOGGLES].sort());
    for (const feature of A11Y_FEATURES) expect(feature.label).toMatch(/[֐-׿]/);
  });
});

/** Run the inline script against a stand-in browser and return the attributes it set. */
function runBoot(stored: string | null, options: { storageThrows?: boolean } = {}): Record<string, string> {
  const attributes: Record<string, string> = {};
  const context = {
    window: {
      localStorage: {
        getItem: (key: string) => {
          if (options.storageThrows) throw new Error('SecurityError');
          return key === A11Y_STORAGE_KEY ? stored : null;
        },
      },
    },
    document: { documentElement: { setAttribute: (name: string, value: string) => { attributes[name] = value; } } },
  };
  vm.runInNewContext(A11Y_BOOT_SCRIPT, context);
  return attributes;
}

describe('the pre-paint script', () => {
  const STORED = [
    null, '', 'garbage', '[]', '[true]', '42', '"x"', '{}', '{"text":0}', '{"text":5}', '{"text":6}', '{"text":-1}',
    '{"text":-2}', '{"text":2.5}', '{"text":"3"}', '{"contrast":true,"links":true,"motion":true,"spacing":true,"font":true}',
    '{"contrast":"true","links":1}', '{"text":3,"motion":true,"unknown":true}', '{"__proto__":{"contrast":true}}',
  ];

  it.each(STORED)('agrees with the toolbar for %j', (stored) => {
    const expected = Object.fromEntries(
      Object.entries(preferenceAttributes(readPreferences(stored))).filter((entry): entry is [string, string] => entry[1] !== null),
    );
    expect(runBoot(stored)).toEqual(expected);
  });

  it('does nothing, and throws nothing, when storage is blocked', () => {
    expect(runBoot('{"text":3}', { storageThrows: true })).toEqual({});
  });

  it('is plain ES5 with the constants written in, no eval and no network', () => {
    expect(A11Y_BOOT_SCRIPT).toContain(JSON.stringify(A11Y_STORAGE_KEY));
    expect(A11Y_BOOT_SCRIPT).toContain(JSON.stringify(A11Y_TOGGLES));
    expect(A11Y_BOOT_SCRIPT).not.toMatch(/=>|\blet\b|\bconst\b|eval|Function\(|fetch|XMLHttpRequest|innerHTML|<\//);
    expect(A11Y_BOOT_SCRIPT.length).toBeLessThan(700);
  });
});

// ── What each preference does ───────────────────────────────────────────────

describe('the adjustment stylesheet', () => {
  const css = readFileSync('src/core/a11y/a11y.css', 'utf8');

  it('sets the root font size for every text step, as a share of the visitor\'s own size', () => {
    for (const [level, percent] of Object.entries(TEXT_SCALE)) {
      if (level === '0') {
        expect(css).not.toContain(`[data-a11y-text='0']`);
        continue;
      }
      expect(css, `step ${level}`).toContain(`html[data-a11y-text='${level}'] { font-size: ${percent}%; }`);
    }
  });

  it('never scales the page with transform or zoom', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rules).not.toMatch(/transform\s*:/);
    expect(rules).not.toMatch(/(^|[^-])zoom\s*:/m);
  });

  it('has a rule for every switch, and nothing that applies without one', () => {
    for (const key of A11Y_TOGGLES) {
      if (key === 'contrast') continue; // the palette lives with the tokens (theme.ts); the rest is here
      expect(css, key).toContain(`html[data-a11y-${key}]`);
    }
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    // Outside media queries for system preferences, every selector names a toolbar attribute or only defines a variable.
    const selectors = [...rules.matchAll(/(^|})\s*([^{}@]+)\{/g)].map((match) => match[2]!.trim());
    for (const selector of selectors) {
      if (selector === ':root' || selector.startsWith('[data-a11y-trigger]') || selector === '::placeholder') continue;
      expect(selector, selector).toMatch(/data-a11y-/);
    }
  });

  it('applies the WCAG 2.2 text-spacing values', () => {
    expect(css).toContain('letter-spacing: 0.12em !important');
    expect(css).toContain('word-spacing: 0.16em !important');
    expect(css).toMatch(/line-height: 1\.8 !important/);
  });

  it('is loaded by the site shell, together with the pieces of the toolbar', () => {
    const layout = readFileSync('src/app/(site)/layout.tsx', 'utf8');
    expect(layout).toContain("import '@core/a11y/a11y.css'");
    expect(layout).toContain("settings.accessibility?.toolbar !== false");
    // The pre-paint script runs before anything is drawn; the shortcut is the
    // second stop after the skip link; the panel is rendered.
    const body = layout.slice(layout.indexOf('return ('));
    expect(body.indexOf('<AccessibilityBoot')).toBeLessThan(body.indexOf('href="#main"'));
    expect(body.indexOf('href="#main"')).toBeLessThan(body.indexOf('<AccessibilityShortcut'));
    expect(body.indexOf('<AccessibilityShortcut')).toBeLessThan(body.indexOf('<Header'));
    expect(body).toContain('<AccessibilityPanel');
  });
});

// ── Contrast ────────────────────────────────────────────────────────────────

describe('contrast arithmetic', () => {
  it('matches the WCAG definition', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#fff', '#000')).toBe(contrastRatio('#000000', '#ffffff'));
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(parseHex('nope')).toBeNull();
  });

  it('darkens or lightens only as far as needed, and leaves a passing colour alone', () => {
    expect(ensureContrast('#325b92', '#ffffff', 4.5)).toBe('#325b92');
    for (const hex of ['#f5c400', '#00a3e0', '#ff6b6b', '#ffffff', '#9be15d']) {
      const fixed = ensureContrast(hex, '#ffffff', 7);
      expect(contrastRatio(fixed, '#ffffff'), hex).toBeGreaterThanOrEqual(7);
    }
    expect(contrastRatio(ensureContrast('#203040', '#000000', 7), '#000000')).toBeGreaterThanOrEqual(7);
  });
});

describe('high contrast', () => {
  const textTokens = ['ink', 'inkSoft', 'inkMuted'] as const;
  const surfaces = ['surface', 'surfaceAlt', 'surfaceSunken', 'card'] as const;

  it.each([['light', HIGH_CONTRAST_LIGHT], ['dark', HIGH_CONTRAST_DARK]] as const)('holds every text token to 7:1 on every surface (%s)', (_, palette) => {
    for (const text of textTokens) {
      for (const surface of surfaces) {
        expect(contrastRatio(palette[text]!, palette[surface]!), `${text} on ${surface}`).toBeGreaterThanOrEqual(7);
      }
    }
    // Lines that outline a control must be visible: 3:1 at the least.
    expect(contrastRatio(palette.line!, palette.surface!)).toBeGreaterThanOrEqual(3);
  });

  it.each(['#325b92', '#f5c400', '#00a3e0', '#e91e63', '#ffffff', '#111111'])('keeps any brand %s readable as text and under white text', (brand) => {
    const ramp = highContrastRamp(brand);
    for (const step of [500, 600, 700, 800, 900, 950] as const) {
      expect(contrastRatio(ramp[step]!, '#ffffff'), `step ${step}`).toBeGreaterThanOrEqual(7);
    }
    expect(contrastRatio(toolbarAccent(brand), '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('applies on the toolbar switch and on the system preference, and adds a dark variant only for a dark palette', () => {
    const input = { brand: '#325b92', accent: '#bf5622', success: '#1f7a4d', warning: '#9a6200', danger: '#b42318' };
    const light = accessibilityThemeCss(input);
    expect(light).toContain(':root[data-a11y-contrast]{');
    expect(light).toContain('@media (prefers-contrast:more){:root{');
    expect(light).toContain('--a11y-accent:');
    expect(light).not.toContain('prefers-color-scheme');
    const dark = accessibilityThemeCss({ ...input, dark: true });
    expect(dark).toContain(":root[data-theme='dark'][data-a11y-contrast]");
    expect(dark).toContain("@media (prefers-color-scheme:dark){:root[data-a11y-contrast]:not([data-theme='light'])");
  });
});

describe('the site palette', () => {
  it('passes WCAG AA for every pair of colours the site puts together', () => {
    const problems = themeContrastProblems();
    expect(problems.map((p) => `${p.name}: ${p.ratio.toFixed(2)}:1 < ${p.minimum}:1`)).toEqual([]);
    expect(themeContrastPairs().length).toBeGreaterThan(15);
  });

  it('catches the muted grey the base used to ship, which failed on the footer background', () => {
    const before = { ...theme, colors: { ...theme.colors, inkMuted: '#6b7685' } };
    expect(themeContrastProblems(before).map((p) => p.name)).toContain('inkMuted text on surfaceAlt');
  });

  it('measures a dark palette too, once one is declared', () => {
    const dark = { ...theme, dark: { surface: '#101216', ink: '#eef1f5', inkSoft: '#9aa3ad', inkMuted: '#3a4048' } };
    expect(themeContrastProblems(dark).some((p) => p.name.startsWith('dark palette: inkMuted'))).toBe(true);
  });

  it('reports exactly the pairs that fall short', () => {
    expect(contrastFindings([
      { name: 'ok', foreground: '#000000', background: '#ffffff', minimum: 4.5 },
      { name: 'low', foreground: '#999999', background: '#ffffff', minimum: 4.5 },
    ]).map((finding) => finding.name)).toEqual(['low']);
  });

  it('darkens a brand colour from Settings that white button text could not be read on', () => {
    expect(readableBrandOverride('#325b92')).toBe('#325b92');
    const yellow = readableBrandOverride('#f5c400')!;
    expect(contrastRatio(yellow, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(readableBrandOverride('')).toBeUndefined();
    expect(readableBrandOverride('red')).toBeUndefined();
  });
});

// ── Settings and the statement ──────────────────────────────────────────────

describe('accessibility settings', () => {
  const group = settingsGroups.find((g) => g.key === 'accessibility')!;

  it('turns the toolbar on for every new site and claims no assessment', () => {
    expect(siteSettingsDefaults.accessibility.toolbar).toBe(true);
    expect(siteSettingsDefaults.accessibility.toolbarPosition).toBe('auto');
    expect(siteSettingsDefaults.accessibility.conformance).toBe('not-assessed');
    expect(siteSettingsDefaults.accessibility.checks).toEqual([]);
  });

  it('validates through the same field system as every other group', () => {
    const schema = objectSchema(group.fields);
    expect(schema.safeParse(siteSettingsDefaults.accessibility).success).toBe(true);
    expect(schema.safeParse({ ...siteSettingsDefaults.accessibility, conformance: 'certified' }).success).toBe(false);
    expect(schema.safeParse({ ...siteSettingsDefaults.accessibility, toolbarPosition: 'top' }).success).toBe(false);
    expect(schema.safeParse({ ...siteSettingsDefaults.accessibility, coordinatorEmail: 'not-an-email' }).success).toBe(false);
  });

  it('keeps the old contact field, hidden, so an existing value is not lost', () => {
    const legacy = settingsGroups.find((g) => g.key === 'legal')!.fields.find((f) => f.name === 'accessibilityContact')!;
    expect(legacy.hidden).toBe(true);
  });

  it('places the button in the corner the owner asked for, in either direction', () => {
    expect(accessibilitySide('auto', 'rtl')).toBe('end');
    expect(accessibilitySide(undefined, 'ltr')).toBe('end');
    expect(accessibilitySide('right', 'rtl')).toBe('start');
    expect(accessibilitySide('right', 'ltr')).toBe('end');
    expect(accessibilitySide('left', 'rtl')).toBe('end');
    expect(accessibilitySide('left', 'ltr')).toBe('start');
  });
});

function statementSettings(patch: {
  accessibility?: Partial<SiteSettings['accessibility']>;
  legal?: Partial<SiteSettings['legal']>;
  contact?: Partial<SiteSettings['contact']>;
} = {}): Pick<SiteSettings, 'accessibility' | 'legal' | 'contact'> {
  return {
    accessibility: { ...siteSettingsDefaults.accessibility, ...patch.accessibility },
    legal: { ...siteSettingsDefaults.legal, ...patch.legal },
    contact: { ...siteSettingsDefaults.contact, ...patch.contact },
  };
}

describe('the accessibility statement', () => {
  it('claims conformance only when the owner says a full check was made', () => {
    for (const status of [undefined, 'not-assessed', 'partial'] as const) {
      expect(statementStatus(status).text, String(status)).not.toContain('נמצא תואם');
    }
    expect(statementStatus('not-assessed').text).toContain('טרם בוצעה');
    expect(statementStatus('full').text).toContain('נמצא תואם');
  });

  it('reaches the accessibility contact first, then the old field, then the business, then the form', () => {
    expect(statementContact(statementSettings({ accessibility: { coordinatorName: 'דנה', coordinatorEmail: 'a11y@example.co.il' } })))
      .toMatchObject({ source: 'coordinator', name: 'דנה', email: 'a11y@example.co.il' });
    expect(statementContact(statementSettings({ accessibility: { coordinatorPhone: '050-1234567' } })).phone)
      .toEqual({ href: 'tel:0501234567', display: '050-1234567' });
    // A site seeded before the dedicated fields existed: its value still shows.
    expect(statementContact(statementSettings({ legal: { accessibilityContact: 'יוסי, 03-1234567' } })))
      .toEqual({ source: 'legacy', text: 'יוסי, 03-1234567' });
    expect(statementContact(statementSettings({ contact: { phone: '+972501234567', phoneDisplay: '050-123-4567', email: 'office@example.co.il' } })))
      .toMatchObject({ source: 'business', phone: { href: 'tel:+972501234567', display: '050-123-4567' }, email: 'office@example.co.il' });
    // Nothing anywhere: the form, which every site has — never a promise of missing details.
    expect(statementContact(statementSettings())).toEqual({ source: 'form' });
  });

  it('lists only the checks that were ticked, with their labels', () => {
    expect(performedChecks([])).toEqual([]);
    expect(performedChecks(['keyboard', 'automated', 'made-up'])).toEqual(['ניווט מלא במקלדת בכל העמודים', 'בדיקה אוטומטית בכלי axe']);
  });

  it('describes the toolbar only when it is on', () => {
    expect(toolbarDescription(false)).toEqual([]);
    expect(toolbarDescription(true).join(' ')).toContain('200%');
    expect(builtInMeasures(false).join(' ')).not.toContain('התאמות הנגישות');
    expect(builtInMeasures(true).join(' ')).toContain('התאמות הנגישות');
  });

  it('formats dates the Israeli way and leaves a bad one out', () => {
    expect(formatStatementDate('2026-10-12')).toBe('12.10.2026');
    expect(formatStatementDate('2026-03-01T23:30:00.000Z')).toBe('2.3.2026');
    expect(formatStatementDate('')).toBeNull();
    expect(formatStatementDate('yesterday')).toBeNull();
  });

  it('is a fixed route, so the toolbar and the footer always have something to link to', async () => {
    const { staticRoutes } = await import('@site/routes');
    expect(staticRoutes).toContain('/accessibility');
    expect(statSync('src/app/(site)/accessibility/page.tsx').isFile()).toBe(true);
  });
});

// ── Markup guards the whole site is held to ─────────────────────────────────

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(tsx?|css)$/.test(entry)) out.push(full);
  }
  return out;
}

describe('markup guards', () => {
  const files = sourceFiles('src');

  it('never lets the page be zoomed out of reach', () => {
    const layout = readFileSync('src/app/layout.tsx', 'utf8');
    expect(layout).not.toMatch(/maximumScale|userScalable|user-scalable|maximum-scale/);
  });

  it('uses no positive tabindex, which would reorder the keyboard path', () => {
    const offenders = files.filter((file) => /tabIndex=\{\s*[1-9]|tabindex="[1-9]/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('draws the focus ring as an outline, which no shadow utility or forced-colours mode removes', () => {
    const css = readFileSync('src/styles/globals.css', 'utf8');
    const rule = css.slice(css.indexOf(':focus-visible {'), css.indexOf('}', css.indexOf(':focus-visible {')));
    expect(rule).toMatch(/outline: var\(--focus-width\) solid/);
    expect(rule).not.toMatch(/outline:\s*none/);
  });

  it('animates through the variants that also hear the toolbar, not Tailwind\'s system-only ones', () => {
    const offenders = files.filter((file) => /\bmotion-(?:safe|reduce):/.test(readFileSync(file, 'utf8')));
    expect(offenders, 'use motion-ok: / motion-off: (tailwind.config.ts)').toEqual([]);
    const config = readFileSync('tailwind.config.ts', 'utf8');
    expect(config).toContain(":root:not([data-a11y-motion]) &");
    expect(config).toContain(":root[data-a11y-motion] &");
  });

  it('lets no floating control position itself outside the floating layer', () => {
    const offenders = sourceFiles('src/site/components')
      .filter((file) => !file.endsWith('FloatingControls.tsx'))
      .filter((file) => /\bfixed\b[^"'`]*\bbottom-/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
