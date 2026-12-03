import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { entryJsonLd } from '@core/seo/jsonld';
import { JsonLd } from '@core/seo/JsonLd';
import { readSingleton } from '@core/content/render';
import { getContentType, requireContentType } from '@core/content/registry';
import { getSiteSettings } from '@core/content/settings';
import { buildEntryMetadata, buildMetadata } from '@core/seo/metadata';
import { prepareForm } from '@core/forms/result';
import { renderMarkdown } from '@core/security/sanitize';
import { Container, Prose } from '@site/components/primitives';
import { SiteForm } from '@site/components/SiteForm';
import { Icon } from '@site/components/Icon';
import { telHref, whatsappHref } from '@core/util/phone';

/**
 * Contact page.
 *
 * The form sits first on mobile because that is what the visitor came for; on
 * desktop the reassurance column sits beside it. Direct contact details are
 * always visible — some people will never fill in a form, and hiding the phone
 * number behind one costs real enquiries.
 */

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const entry = await readSingleton('contact');
  const definition = getContentType('contact');
  if (!entry || !definition) return buildMetadata({ path: '/contact', title: 'יצירת קשר' });
  return buildEntryMetadata(definition, entry, '/contact');
}

export default async function ContactPage() {
  const [entry, settings, contactForm] = await Promise.all([readSingleton('contact'), getSiteSettings(), prepareForm('contact')]);
  const data = (entry?.data ?? {}) as Record<string, any>;
  const contact = settings.contact ?? {};
  const tel = telHref(contact.phone);
  const whatsapp = whatsappHref(contact.whatsapp, contact.whatsappMessage, contact.countryCode);

  const reassurances: Array<{ text: string }> = Array.isArray(data.reassurances) ? data.reassurances : [];
  const map = data.showMap && contact.mapUrl ? contact.mapUrl : '';
  // A heading over an empty list reads, to a screen reader, as a section with
  // nothing in it; with no direct details yet, the block is left out.
  const hasDirect = Boolean(tel || whatsapp || contact.email || contact.hours || contact.city || map);
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const structured = entry ? await entryJsonLd(requireContentType('contact'), entry, '/contact') : null;

  return (
    <Container className="grid gap-12 py-14 sm:py-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-20">
      <div>
        <h1 className="text-4xl sm:text-5xl">{data.heading || 'דברו איתנו'}</h1>
        {data.lead ? <p className="mt-4 max-w-xl text-lg leading-relaxed text-ink-soft">{data.lead}</p> : null}
        <div className="mt-8">
          <SiteForm {...contactForm} />
        </div>
      </div>

      <aside className="space-y-8 lg:pt-4">
        {reassurances.length > 0 ? (
          <ul className="space-y-3 rounded-lg border border-line bg-surface-alt p-6">
            {reassurances.map((item) => (
              <li key={item.text} className="flex items-start gap-2.5 leading-relaxed text-ink">
                <Icon name="check" className="mt-1 shrink-0 text-success" />
                <span>{item.text}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {hasDirect ? (
          <div>
            <h2 className="text-lg font-semibold text-ink">דרכים נוספות</h2>
            <ul className="mt-4 space-y-3.5 text-ink-soft">
              {tel ? (
                <li>
                  <a href={tel!} className="inline-flex items-center gap-2.5 text-lg hover:text-brand-700">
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
                    className="inline-flex items-center gap-2.5 text-lg hover:text-brand-700"
                  >
                    <Icon name="whatsapp" className="text-ink-muted" />
                    וואטסאפ
                  </a>
                </li>
              ) : null}
              {contact.email ? (
                <li>
                  <a href={`mailto:${contact.email}`} className="inline-flex items-center gap-2.5 hover:text-brand-700">
                    <Icon name="mail" className="text-ink-muted" />
                    <span dir="ltr">{contact.email}</span>
                  </a>
                </li>
              ) : null}
              {contact.hours ? (
                <li className="inline-flex items-center gap-2.5">
                  <Icon name="clock" className="text-ink-muted" />
                  {contact.hours}
                </li>
              ) : null}
              {contact.city ? (
                <li className="inline-flex items-center gap-2.5">
                  <Icon name="map-pin" className="text-ink-muted" />
                  {[contact.street, contact.city].filter(Boolean).join(', ')}
                </li>
              ) : null}
            </ul>

            {data.showMap && contact.mapUrl ? (
              <a
                href={contact.mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-2 text-brand-700 underline underline-offset-4"
              >
                פתיחת מפה וניווט
                <Icon name="external" size={15} />
              </a>
            ) : null}
          </div>
        ) : null}

        {data.notes ? <Prose html={renderMarkdown(String(data.notes))} className="text-base" /> : null}
      </aside>
      {structured ? <JsonLd id="ld-contact" data={[structured]} nonce={nonce} /> : null}
    </Container>
  );
}
