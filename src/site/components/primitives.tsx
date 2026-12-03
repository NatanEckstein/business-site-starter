import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from './Icon';

/**
 * Layout and text primitives.
 *
 * These exist to keep spacing and measure consistent — not to constrain design.
 * Writing plain JSX and Tailwind classes for a section is expected and
 * encouraged; reach for these when the default rhythm is what you want.
 */

type Tone = 'default' | 'alt' | 'sunken' | 'brand';
type Space = 'tight' | 'normal' | 'loose' | 'none';

const TONE_CLASS: Record<Tone, string> = {
  default: 'bg-surface text-ink',
  alt: 'bg-surface-alt text-ink',
  sunken: 'bg-surface-sunken text-ink',
  brand: 'bg-brand-900 text-ink-inverse',
};

const SPACE_CLASS: Record<Space, string> = {
  none: '',
  tight: 'py-section-tight',
  normal: 'py-section',
  loose: 'py-section-loose',
};

export function Container({ children, className = '', width = 'default' }: {
  children: ReactNode;
  className?: string;
  width?: 'default' | 'narrow' | 'wide';
}) {
  const max = width === 'narrow' ? 'max-w-3xl' : width === 'wide' ? 'max-w-[1320px]' : 'max-w-container';
  return <div className={`mx-auto w-full ${max} px-5 sm:px-8 ${className}`}>{children}</div>;
}

export function Section({ children, tone = 'default', space = 'normal', className = '', id, ...rest }: {
  children: ReactNode;
  tone?: Tone;
  space?: Space;
  className?: string;
  id?: string;
  'aria-labelledby'?: string;
}) {
  return (
    <section id={id} className={`${TONE_CLASS[tone]} ${SPACE_CLASS[space]} ${className}`} {...rest}>
      {children}
    </section>
  );
}

/**
 * A section heading with an optional lead paragraph.
 * `align="start"` is the default: in Hebrew that is the right edge, and
 * left-aligned-by-default text is one of the clearest signs of an RTL
 * afterthought.
 */
export function SectionHeading({ title, lead, kicker, align = 'start', id, level = 2, className = '' }: {
  title: string;
  lead?: string;
  kicker?: string;
  align?: 'start' | 'center';
  id?: string;
  level?: 2 | 3;
  className?: string;
}) {
  const Tag = level === 2 ? 'h2' : 'h3';
  return (
    <div className={`${align === 'center' ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl'} ${className}`}>
      {kicker ? (
        <p className="mb-2 text-sm font-semibold tracking-wide text-brand-700">{kicker}</p>
      ) : null}
      <Tag id={id} className={level === 2 ? 'text-3xl sm:text-4xl' : 'text-2xl'}>{title}</Tag>
      {lead ? <p className="mt-3 text-lg leading-relaxed text-ink-soft">{lead}</p> : null}
    </div>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'quiet';

const BUTTON_CLASS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 shadow-sm',
  secondary: 'bg-surface text-ink border border-line-strong hover:border-brand-500 hover:text-brand-700',
  quiet: 'text-brand-700 hover:text-brand-800 underline underline-offset-4 decoration-brand-300 hover:decoration-brand-600',
};

export function ActionLink({ href, children, variant = 'primary', icon, className = '', ...rest }: {
  href: string;
  children: ReactNode;
  variant?: ButtonVariant;
  icon?: string;
  className?: string;
  rel?: string;
  target?: string;
}) {
  const base =
    variant === 'quiet'
      ? 'inline-flex items-center gap-1.5 font-medium transition-colors'
      : 'inline-flex items-center justify-center gap-2 rounded px-5 py-3 text-base font-semibold transition-colors';
  const external = /^https?:|^tel:|^mailto:/.test(href);
  const content = (
    <>
      {children}
      {icon ? <Icon name={icon} className="shrink-0 text-[1.1em]" /> : null}
    </>
  );
  if (external) {
    return (
      <a href={href} className={`${base} ${BUTTON_CLASS[variant]} ${className}`} {...rest}>
        {content}
      </a>
    );
  }
  return (
    <Link href={href} className={`${base} ${BUTTON_CLASS[variant]} ${className}`} {...rest}>
      {content}
    </Link>
  );
}

/** Rendered rich text. The HTML has already been sanitised on the way in. */
export function Prose({ html, className = '' }: { html: string; className?: string }) {
  return <div className={`prose-site ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * Latin text inside Hebrew copy. Wrapping it isolates the bidi run so trailing
 * punctuation and numbers stay where the reader expects them.
 */
export function Ltr({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span dir="ltr" lang="en" className={`inline-block ${className}`}>
      {children}
    </span>
  );
}

/** A number in Hebrew text: kept LTR with tabular figures. */
export function Num({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`num ${className}`}>{children}</span>;
}
