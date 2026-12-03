import { Container, ActionLink } from '@site/components/primitives';
import { SiteImage } from '@site/components/SiteImage';

/**
 * Hero.
 *
 * Deliberately not full-screen: the first screen should show the promise *and*
 * the beginning of what is underneath, so the visitor knows there is more.
 * Text leads, the image supports. With no image the layout narrows rather than
 * stretching a single column across the page.
 */
export function Hero({ kicker, title, lead, imageId, primary, secondary }: {
  kicker?: string;
  title: string;
  lead?: string;
  imageId?: string | null;
  primary?: { label?: string; href?: string };
  secondary?: { label?: string; href?: string };
}) {
  const hasImage = Boolean(imageId);

  return (
    <section className="border-b border-line bg-surface">
      <Container className={`grid items-center gap-10 py-14 sm:py-20 ${hasImage ? 'lg:grid-cols-[1.05fr_0.95fr] lg:gap-16' : ''}`}>
        <div className={hasImage ? '' : 'max-w-3xl'}>
          {kicker ? <p className="mb-3 text-sm font-semibold text-brand-700">{kicker}</p> : null}
          <h1 className="text-4xl leading-[1.1] sm:text-5xl lg:text-[3.4rem]">{title}</h1>
          {lead ? (
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-soft sm:text-xl">{lead}</p>
          ) : null}
          {primary?.label || secondary?.label ? (
            <div className="mt-8 flex flex-wrap items-center gap-3">
              {primary?.label ? (
                <ActionLink href={primary.href || '/contact'} icon="arrow">
                  {primary.label}
                </ActionLink>
              ) : null}
              {secondary?.label ? (
                <ActionLink href={secondary.href || '#'} variant="secondary">
                  {secondary.label}
                </ActionLink>
              ) : null}
            </div>
          ) : null}
        </div>

        {hasImage ? (
          <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-surface-sunken">
            <SiteImage mediaId={imageId} fill priority sizes="(max-width: 1024px) 100vw, 46vw" />
          </div>
        ) : null}
      </Container>
    </section>
  );
}
