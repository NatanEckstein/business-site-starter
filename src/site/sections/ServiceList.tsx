import Link from 'next/link';
import { Container, SectionHeading } from '@site/components/primitives';
import { SiteImage } from '@site/components/SiteImage';
import { Icon } from '@site/components/Icon';
import type { PublishedEntry } from '@core/content/types';

/**
 * Services.
 *
 * An editorial list: each row alternates which side carries the image, so the
 * page has rhythm instead of the flat three-card grid that marks a template.
 * Services with no image fall back to a typographic row that still looks
 * finished.
 */
export function ServiceList({ services, title, lead, kicker, headingId }: {
  services: PublishedEntry[];
  title?: string;
  lead?: string;
  kicker?: string;
  headingId?: string;
}) {
  if (services.length === 0) return null;
  // Under a section title the services are its subsections; on a page whose
  // only heading is the <h1>, they are the page's own sections. A skipped
  // level breaks the outline a screen reader navigates by.
  const ItemHeading = title ? 'h3' : 'h2';

  return (
    <section className="bg-surface-alt py-section" aria-labelledby={headingId}>
      <Container>
        {title ? <SectionHeading id={headingId} title={title} lead={lead} kicker={kicker} className="mb-10" /> : null}
        <ul className="divide-y divide-line border-y border-line">
          {services.map((service, index) => {
            const imageId = service.data.image as string | null;
            const summary = String(service.data.summary ?? '');
            const icon = String(service.data.icon ?? '');
            return (
              <li key={service.id}>
                <Link
                  href={`/services/${service.slug}`}
                  className="group grid items-center gap-6 py-8 transition-colors hover:bg-surface sm:grid-cols-[auto_1fr_auto] sm:gap-8"
                >
                  {imageId ? (
                    <div className={`relative h-28 w-full overflow-hidden rounded bg-surface-sunken sm:h-24 sm:w-36 ${index % 2 ? 'sm:order-2' : ''}`}>
                      {/* The service's title, right beside it, already names the link: here the picture only decorates. */}
                      <SiteImage mediaId={imageId} decorative fill sizes="160px" />
                    </div>
                  ) : icon ? (
                    <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                      <Icon name={icon} size={24} />
                    </span>
                  ) : null}

                  <div>
                    <ItemHeading className="text-xl font-semibold text-ink group-hover:text-brand-700">{service.title}</ItemHeading>
                    {summary ? <p className="mt-1.5 max-w-2xl leading-relaxed text-ink-soft">{summary}</p> : null}
                  </div>

                  <span className="hidden items-center gap-1 text-sm font-medium text-brand-700 sm:inline-flex">
                    לפרטים
                    <Icon name="chevron" className="transition-transform motion-ok:group-hover:-translate-x-1 motion-ok:rtl:group-hover:translate-x-1" />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}
