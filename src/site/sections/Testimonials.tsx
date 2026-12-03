import { Container, SectionHeading } from '@site/components/primitives';
import { Icon } from '@site/components/Icon';
import type { TestimonialItem } from '@site/content-types/sections';

/**
 * Testimonials.
 *
 * A single quote gets the whole width and reads as a statement; several become
 * a two-column set. Nothing renders when there are none — an empty "what our
 * clients say" heading costs more trust than it earns. Only quotes the owner
 * marked as approved by the customer reach this component
 * (`testimonialItems()`).
 */
export function Testimonials({ items, title, headingId }: {
  items: TestimonialItem[];
  title?: string;
  headingId?: string;
}) {
  if (items.length === 0) return null;
  const single = items.length === 1;

  return (
    <section className="bg-surface py-section" aria-labelledby={headingId}>
      <Container width={single ? 'narrow' : 'default'}>
        {title ? <SectionHeading id={headingId} title={title} className="mb-10" /> : null}
        <ul className={single ? '' : 'grid gap-8 md:grid-cols-2'}>
          {items.map((item, index) => (
            <li key={`${index}-${item.name}`} className="border-t-2 border-brand-200 pt-6">
              <Icon name="quote" size={22} className="mb-3 text-brand-300" />
              <blockquote className={`leading-relaxed text-ink ${single ? 'text-xl sm:text-2xl' : 'text-lg'}`}>
                {item.quote}
              </blockquote>
              <div className="mt-5">
                <p className="font-semibold text-ink">{item.name}</p>
                {item.role ? <p className="text-sm text-ink-muted">{item.role}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
