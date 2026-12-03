import { Container, SectionHeading, Prose } from '@site/components/primitives';
import { Icon } from '@site/components/Icon';
import { renderMarkdown } from '@core/security/sanitize';
import type { FaqItem } from '@site/content-types/sections';

/**
 * Frequently asked questions, built on native <details>.
 *
 * That gives keyboard support, screen-reader semantics and in-page search for
 * free — all of which a hand-rolled accordion has to re-implement and usually
 * gets wrong. The marker is on the inline start so it reads correctly in RTL.
 * Pair it with `faqJsonLd()` on the same page so search engines see the same
 * questions.
 */
export function FaqList({ items, title, lead, headingId, tone = 'alt' }: {
  items: FaqItem[];
  title?: string;
  lead?: string;
  headingId?: string;
  tone?: 'alt' | 'default';
}) {
  if (items.length === 0) return null;

  return (
    <section className={`${tone === 'alt' ? 'bg-surface-alt' : 'bg-surface'} py-section`} aria-labelledby={headingId}>
      <Container width="narrow">
        {title ? <SectionHeading id={headingId} title={title} lead={lead} className="mb-8" /> : null}
        <div className="divide-y divide-line border-y border-line">
          {items.map((item, index) => (
            <details key={`${index}-${item.question}`} className="group py-4">
              <summary className="flex cursor-pointer list-none items-start gap-3 text-lg font-semibold text-ink [&::-webkit-details-marker]:hidden">
                <Icon
                  name="plus"
                  size={20}
                  className="mt-1 shrink-0 text-brand-600 transition-transform group-open:rotate-45"
                />
                <span>{item.question}</span>
              </summary>
              <Prose html={renderMarkdown(item.answer)} className="mt-3 ps-8 text-base" />
            </details>
          ))}
        </div>
      </Container>
    </section>
  );
}
