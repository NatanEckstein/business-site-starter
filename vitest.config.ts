import { configDefaults, defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));

/**
 * TWO PROJECTS, TWO MEANINGS OF `@site`.
 *
 * engine — every test file not listed in SITE_TESTS. The engine's guarantees
 *   (drafts, publishing, the sitemap, forms, exports, share images…) are
 *   tested against the reference site in `tests/fixtures/reference-site`: a
 *   frozen copy of the template's example content types, forms, settings and
 *   routes. The four declarations the core reads (docs/CORE-BOUNDARIES.md)
 *   resolve there, so a site that renames, removes or changes its own types,
 *   routes, settings or forms keeps every engine test meaningful and passing.
 *   Every other `@site/…` module (theme, components, sections) is the site's
 *   own. A check in an engine file that is about the site's own declarations
 *   imports them by path (`../src/site/…`) and says so.
 *
 * site — SITE_TESTS: tests whose subject is the site itself (its RTL markup,
 *   palette, accessibility settings, page files, listing pages, share-image
 *   fonts). `@site` is `src/site` throughout, the engine included. A new test
 *   of that kind is added to this list.
 */
const SITE_TESTS = [
  'tests/accessibility.test.ts',
  'tests/rtl-and-rendering.test.ts',
  'tests/site-listings.test.ts',
  'tests/site-share-image-fonts.test.ts',
];

const REFERENCE_SITE = {
  'content-types': 'tests/fixtures/reference-site/content-types/index.ts',
  forms: 'tests/fixtures/reference-site/forms.ts',
  settings: 'tests/fixtures/reference-site/settings.ts',
  routes: 'tests/fixtures/reference-site/routes.ts',
};

const siteAliases = [
  { find: '@', replacement: here('./src') },
  { find: '@core', replacement: here('./src/core') },
  { find: '@site', replacement: here('./src/site') },
  { find: 'server-only', replacement: here('./tests/stubs/server-only.ts') },
];

// Exact matches, ahead of the general `@site`: `@site/content-types/sections`
// and the rest stay the site's own.
const referenceAliases = Object.entries(REFERENCE_SITE).map(([name, file]) => ({
  find: new RegExp(`^@site/${name}$`),
  replacement: here(`./${file}`),
}));

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    globals: false,
    projects: [
      {
        extends: true,
        resolve: { alias: [...referenceAliases, ...siteAliases] },
        test: { name: 'engine', include: ['tests/**/*.test.ts'], exclude: [...configDefaults.exclude, ...SITE_TESTS] },
      },
      {
        extends: true,
        resolve: { alias: siteAliases },
        test: { name: 'site', include: SITE_TESTS },
      },
    ],
  },
});
