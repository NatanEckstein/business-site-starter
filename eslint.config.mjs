import next from 'eslint-config-next';
import jsxA11y from 'eslint-plugin-jsx-a11y';

/**
 * Lint rules. Kept close to the Next defaults, with the few additions that
 * matter for a codebase several client sites will be cloned from: no unused
 * code, no stray console output in shipped modules, and the accessibility
 * rules a component can be checked against before it ever reaches a browser.
 */

/**
 * eslint-plugin-jsx-a11y's recommended set, as errors: an image without alt, a
 * click handler on a div, a label tied to nothing, an ARIA attribute that does
 * not exist. Next enables five of these as warnings; a site built from this
 * base gets all of them, and `npm run lint` fails on any. Two adjustments:
 * `label-has-for` is deprecated upstream and demands nesting *and* an id at
 * once, which no form here does; label text is often wrapped in a span or two,
 * so the label rule looks three levels deep.
 */
const a11yRules = {
  ...Object.fromEntries(
    Object.entries(jsxA11y.configs.recommended.rules).map(([rule, setting]) => [
      rule,
      Array.isArray(setting) ? ['error', ...setting.slice(1)] : setting === 'off' ? 'off' : 'error',
    ]),
  ),
  'jsx-a11y/label-has-for': 'off',
  'jsx-a11y/label-has-associated-control': ['error', { depth: 3 }],
};

export default [
  { ignores: ['.next/**', 'node_modules/**', 'public/**', 'test-results/**', 'playwright-report/**'] },
  ...next,
  {
    files: ['src/**/*.tsx'],
    rules: a11yRules,
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
    },
  },
  {
    // Scripts are command-line tools; printing is their job.
    files: ['scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
];
