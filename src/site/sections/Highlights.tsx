import { Container } from '@site/components/primitives';
import { Icon } from '@site/components/Icon';

/**
 * Key points.
 *
 * Rendered as a divided list rather than the usual row of identical cards: the
 * points are read one after another, so a list is the honest shape for them.
 * Two, three or four items all look intentional — the layout adapts to the
 * count instead of demanding exactly three.
 */
export function Highlights({ items, title }: {
  title?: string;
  items: Array<{ title: string; body?: string; icon?: string }>;
}) {
  if (items.length === 0) return null;
  const columns = items.length >= 4 ? 'sm:grid-cols-2' : items.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2';
  // Subsections of the title when there is one; otherwise headings in their own right.
  const ItemHeading = title ? 'h3' : 'h2';

  return (
    <section className="border-b border-line bg-surface py-section-tight">
      <Container>
        {title ? <h2 className="mb-8 text-2xl">{title}</h2> : null}
        <ul className={`grid gap-x-10 gap-y-8 ${columns}`}>
          {items.map((item) => (
            <li key={item.title} className="border-t border-line pt-5">
              {item.icon ? <Icon name={item.icon} size={22} className="mb-3 text-brand-600" /> : null}
              <ItemHeading className="text-lg font-semibold text-ink">{item.title}</ItemHeading>
              {item.body ? <p className="mt-2 leading-relaxed text-ink-soft">{item.body}</p> : null}
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
