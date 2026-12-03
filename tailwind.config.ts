import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

/**
 * Tailwind maps every colour to a CSS custom property emitted by
 * `src/site/theme/ThemeStyle.tsx`. Two consequences:
 *   • editing `src/site/theme/tokens.ts` restyles the site with no other edits;
 *   • the admin can override brand colours at runtime without a rebuild.
 *
 * Utilities use logical properties (ps/pe/ms/me, start/end) throughout, so the
 * same classes render correctly in RTL and LTR.
 *
 * Motion goes through the `motion-ok:` and `motion-off:` variants below, which
 * also honour the accessibility toolbar's "stop animations".
 */
const c = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`;

const scale = (name: string) =>
  Object.fromEntries(
    [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step) => [step, c(`${name}-${step}`)]),
  ) as Record<string, string>;

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { ...scale('brand'), DEFAULT: c('brand-600') },
        accent: { ...scale('accent'), DEFAULT: c('accent-500') },
        ink: { DEFAULT: c('ink'), soft: c('ink-soft'), muted: c('ink-muted'), inverse: c('ink-inverse') },
        surface: { DEFAULT: c('surface'), alt: c('surface-alt'), sunken: c('surface-sunken') },
        card: c('card'),
        line: { DEFAULT: c('line'), strong: c('line-strong') },
        success: c('success'),
        warning: c('warning'),
        danger: c('danger'),
      },
      fontFamily: {
        display: 'var(--font-display)',
        sans: 'var(--font-body)',
        mono: 'var(--font-mono)',
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        DEFAULT: 'var(--radius-md)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        card: 'var(--radius-card)',
        pill: 'var(--radius-pill)',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        DEFAULT: 'var(--shadow-md)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
      },
      spacing: {
        'section-tight': 'var(--section-tight)',
        section: 'var(--section-normal)',
        'section-loose': 'var(--section-loose)',
      },
      maxWidth: {
        prose: 'var(--measure-prose)',
        container: 'var(--measure-container)',
      },
      transitionTimingFunction: { brand: 'var(--motion-ease)' },
      transitionDuration: {
        fast: 'var(--motion-fast)',
        DEFAULT: 'var(--motion-normal)',
        slow: 'var(--motion-slow)',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: { 'fade-up': 'fade-up var(--motion-slow) var(--motion-ease) both' },
    },
  },
  plugins: [
    /*
     * Motion that answers to both switches a visitor has: the system's
     * "reduce motion" and the toolbar's "stop animations" (`data-a11y-motion`
     * on <html>). Tailwind's own `motion-safe:` / `motion-reduce:` only hear the
     * first, so the site uses these:
     *   motion-ok:animate-fade-up         animates only when neither asks to stop
     *   motion-off:hidden                 the still alternative, when either does
     */
    plugin(({ addVariant }) => {
      addVariant('motion-ok', '@media (prefers-reduced-motion: no-preference) { :root:not([data-a11y-motion]) & }');
      addVariant('motion-off', ['@media (prefers-reduced-motion: reduce) { & }', ':root[data-a11y-motion] &']);
    }),
  ],
} satisfies Config;
