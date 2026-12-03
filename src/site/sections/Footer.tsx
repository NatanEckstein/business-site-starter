import Link from 'next/link';
import { getSiteSettings } from '@core/content/settings';
import { readEntry, visibleLinks } from '@core/content/render';
import { Container } from '@site/components/primitives';
import { Icon } from '@site/components/Icon';
import { telHref, whatsappHref } from '@core/util/phone';

/**
 * Site footer. Everything here comes from Site Settings, so the owner keeps it
 * current without a developer. Empty values simply do not render — a footer
 * with an empty "follow us" row looks worse than one without.
 */
export async function Footer() {
  const settings = await getSiteSettings();
  const business = settings.business ?? {};
  const contact = settings.contact ?? {};
  const tel = telHref(contact.phone);
  const whatsapp = whatsappHref(contact.whatsapp, contact.whatsappMessage, contact.countryCode);

  const social = Object.entries(settings.social ?? {}).filter(([, url]) => typeof url === 'string' && url.startsWith('http'));
  // Links to a listing with nothing published yet (`/services`, `/blog`) wait
  // until it has something to show.
  const nav = await visibleLinks(settings.navigation?.footer ?? []);
  const year = new Date().getFullYear();
  const hasContact = Boolean(tel || whatsapp || contact.email || contact.city || contact.hours);
  // The floating buttons sit over the bottom corners. Room under the last row
  // lets the page scroll clear of them, so no link ends up hidden underneath.
  const floating = settings.accessibility?.toolbar !== false || Boolean(contact.showFloatingWhatsapp && whatsapp);

  // The legal strip links only to documents that really exist. A page the owner
  // removed must not leave a permanent 404 at the bottom of every screen.
  const [accessibility, privacy, terms] = await Promise.all([
    readEntry('page', 'accessibility'),
    readEntry('page', 'privacy'),
    readEntry('page', 'terms'),
  ]);
  // The accessibility statement always exists: `/accessibility` is built from
  // Settings even when no page was written for it.
  const legalLinks = [
    { href: '/accessibility', label: accessibility?.title || 'הצהרת נגישות' },
    privacy ? { href: '/privacy', label: privacy.title || 'מדיניות פרטיות' } : null,
    terms ? { href: '/terms', label: terms.title || 'תנאי שימוש' } : null,
  ].filter((item): item is { href: string; label: string } => item !== null);

  return (
    <footer className="mt-auto border-t border-line bg-surface-alt">
      <Container className="grid gap-10 py-12 sm:grid-cols-2 lg:grid-cols-4">
        <div className="lg:col-span-2">
          <p className="font-display text-lg font-bold text-ink">{business.name}</p>
          {business.tagline ? <p className="mt-2 max-w-sm leading-relaxed text-ink-soft">{business.tagline}</p> : null}
          {business.registrationNumber ? (
            <p className="mt-3 text-sm text-ink-muted">
              ח.פ./ע.מ. <span className="num">{business.registrationNumber}</span>
            </p>
          ) : null}
        </div>

        {nav.length > 0 ? (
          <nav aria-labelledby="footer-nav-heading">
            <h2 id="footer-nav-heading" className="mb-3 text-sm font-semibold text-ink">קישורים</h2>
            <ul className="space-y-2">
              {nav.map((item) => (
                <li key={`${item.href}-${item.label}`}>
                  <Link href={item.href} className="text-ink-soft transition-colors hover:text-brand-700">
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}

        {hasContact || social.length > 0 ? (
          <div>
            {hasContact ? (
              <>
                <h2 className="mb-3 text-sm font-semibold text-ink">יצירת קשר</h2>
                <ul className="space-y-2.5 text-ink-soft">
                  {tel ? (
                    <li>
                      <a href={tel!} className="inline-flex items-center gap-2 hover:text-brand-700">
                        <Icon name="phone" className="text-ink-muted" />
                        <span dir="ltr">{contact.phoneDisplay || contact.phone}</span>
                      </a>
                    </li>
                  ) : null}
                  {whatsapp ? (
                    <li>
                      <a
                        href={whatsapp}
                       
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 hover:text-brand-700"
                      >
                        <Icon name="whatsapp" className="text-ink-muted" />
                        <span>וואטסאפ</span>
                      </a>
                    </li>
                  ) : null}
                  {contact.email ? (
                    <li>
                      <a href={`mailto:${contact.email}`} className="inline-flex items-center gap-2 hover:text-brand-700">
                        <Icon name="mail" className="text-ink-muted" />
                        <span dir="ltr">{contact.email}</span>
                      </a>
                    </li>
                  ) : null}
                  {contact.city ? (
                    <li className="inline-flex items-center gap-2">
                      <Icon name="map-pin" className="text-ink-muted" />
                      <span>{[contact.street, contact.city].filter(Boolean).join(', ')}</span>
                    </li>
                  ) : null}
                  {contact.hours ? (
                    <li className="inline-flex items-center gap-2">
                      <Icon name="clock" className="text-ink-muted" />
                      <span>{contact.hours}</span>
                    </li>
                  ) : null}
                </ul>
              </>
            ) : null}

            {social.length > 0 ? (
              <ul className="mt-4 flex gap-2">
                {social.map(([network, url]) => (
                  <li key={network}>
                    <a
                      href={url as string}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 w-9 items-center justify-center rounded border border-line text-ink-soft transition-colors hover:border-brand-400 hover:text-brand-700"
                      aria-label={SOCIAL_LABELS[network] ?? network}
                    >
                      <Icon name="external" size={16} />
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </Container>

      <div className="border-t border-line">
        <Container className={`flex flex-col gap-2 pt-5 text-sm text-ink-muted sm:flex-row sm:items-center sm:justify-between ${floating ? 'pb-24' : 'pb-5'}`}>
          <p>
            © <span className="num">{year}</span> {business.legalName || business.name}. כל הזכויות שמורות.
          </p>
          {legalLinks.length ? (
            <p>
              {legalLinks.map((item, index) => (
                <span key={item.href}>
                  {index > 0 ? <span aria-hidden className="mx-2">·</span> : null}
                  <Link href={item.href} className="hover:text-ink">{item.label}</Link>
                </span>
              ))}
            </p>
          ) : null}
        </Container>
      </div>
    </footer>
  );
}

const SOCIAL_LABELS: Record<string, string> = {
  facebook: 'פייסבוק', instagram: 'אינסטגרם', linkedin: 'לינקדאין', youtube: 'יוטיוב', tiktok: 'טיקטוק',
};
