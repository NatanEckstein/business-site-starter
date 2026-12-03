import { telHref } from '@core/util/phone';
import Link from 'next/link';
import { getSiteSettings } from '@core/content/settings';
import { visibleLinks } from '@core/content/render';
import { Container, ActionLink } from '@site/components/primitives';
import { MobileNav } from './MobileNav';
import { SiteImage } from '@site/components/SiteImage';

/**
 * Site header.
 *
 * RTL notes: the logo sits at the inline start (right in Hebrew), navigation
 * flows from there, and the primary action sits at the inline end. Everything
 * uses logical properties, so switching the site to LTR in Settings mirrors the
 * whole bar without touching this file.
 */
export async function Header() {
  const settings = await getSiteSettings();
  // A menu link to a listing with nothing published yet (`/services`, `/blog`)
  // is hidden until there is something to show (`staticRouteListing`).
  const nav = await visibleLinks(settings.navigation?.header ?? []);
  const ctaLabel = settings.navigation?.ctaLabel;
  const business = settings.business ?? {};

  return (
    <header className="sticky top-0 z-40 border-b border-line">
      {/* The see-through background and its blur are a layer of their own, not
          classes on <header>. A backdrop-filter (like a transform or a filter)
          makes its element the containing block of every `position: fixed`
          element inside it, so the mobile menu would open squeezed into the
          header's strip instead of over the whole screen. */}
      <div aria-hidden className="absolute inset-0 -z-10 bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80" />
      {/* A minimum height, not a fixed one: with the text enlarged (the
          accessibility toolbar, or the browser's own setting) the bar grows and
          the menu wraps instead of spilling over the phone number and button. */}
      <Container className="flex min-h-16 items-center gap-x-6 gap-y-2 py-2">
        <Link href="/" className="flex min-w-0 items-center gap-2.5 font-display text-lg font-bold text-ink">
          {business.logoUrl ? (
            <SiteImage mediaId={business.logoUrl} alt={business.name} className="h-8 w-auto shrink-0" height={32} />
          ) : null}
          <span>{business.name}</span>
        </Link>

        <nav aria-label="ניווט ראשי" className="hidden min-w-0 flex-1 md:block">
          <ul className="flex flex-wrap items-center gap-x-1 gap-y-2.5">
            {nav.map((item) => (
              <li key={`${item.href}-${item.label}`}>
                <Link
                  href={item.href}
                  className="rounded px-3 py-2 text-[0.95rem] font-medium text-ink-soft transition-colors hover:bg-surface-alt hover:text-ink"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ms-auto hidden items-center gap-3 md:flex">
          {telHref(settings.contact?.phone) ? (
            <a
              href={telHref(settings.contact?.phone)!}
             
              className="text-[0.95rem] font-medium text-ink-soft transition-colors hover:text-brand-700"
              dir="ltr"
            >
              {settings.contact.phoneDisplay || settings.contact.phone}
            </a>
          ) : null}
          {ctaLabel ? (
            <ActionLink href={settings.navigation?.ctaHref || '/contact'} className="!px-4 !py-2 text-[0.95rem]">
              {ctaLabel}
            </ActionLink>
          ) : null}
        </div>

        <MobileNav
          items={nav}
          ctaLabel={ctaLabel}
          ctaHref={settings.navigation?.ctaHref || '/contact'}
          phone={settings.contact?.phone}
          phoneDisplay={settings.contact?.phoneDisplay}
        />
      </Container>
    </header>
  );
}
