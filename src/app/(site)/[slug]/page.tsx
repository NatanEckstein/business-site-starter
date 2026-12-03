import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { readEntry } from '@core/content/render';
import { requireContentType } from '@core/content/registry';
import { buildEntryMetadata } from '@core/seo/metadata';
import { breadcrumbJsonLd, entryJsonLd } from '@core/seo/jsonld';
import { JsonLd } from '@core/seo/JsonLd';
import { renderMarkdown, toPlainText } from '@core/security/sanitize';
import { faqJsonLd } from '@core/seo/jsonld';
import { faqItems } from '@site/content-types/sections';
import { FaqList } from '@site/sections/FaqList';
import { Container, Prose } from '@site/components/primitives';
import { SiteImage } from '@site/components/SiteImage';
import { ContactCta } from '@site/sections/ContactCta';

/**
 * Generic content page — the catch-all for entries of the `page` type.
 *
 * Static routes such as /services and /contact take priority over this one, so
 * a designed page always wins over the generic layout.
 */

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const entry = await readEntry('page', slug);
  if (!entry) return {};
  return buildEntryMetadata(requireContentType('page'), entry, `/${slug}`);
}

export default async function ContentPage({ params }: Params) {
  const { slug } = await params;
  const entry = await readEntry('page', slug);
  if (!entry) notFound();

  const data = entry.data as Record<string, any>;
  const faqs = faqItems(data);
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const structured = [
    await entryJsonLd(requireContentType('page'), entry, `/${slug}`),
    breadcrumbJsonLd([{ label: 'ראשי', href: '/' }, { label: entry.title, href: `/${slug}` }]),
    faqJsonLd(faqs.map((f) => ({ question: f.question, answer: toPlainText(f.answer) }))),
  ].filter(Boolean);

  return (
    <>
      <article>
        <Container width="narrow" className="pb-8 pt-14 sm:pt-20">
          <h1 className="text-4xl sm:text-5xl">{entry.title}</h1>
          {data.lead ? <p className="mt-4 text-xl leading-relaxed text-ink-soft">{data.lead}</p> : null}
        </Container>

        {data.image ? (
          <Container className="mb-10">
            <div className="relative aspect-[16/8] overflow-hidden rounded-lg bg-surface-sunken">
              <SiteImage mediaId={data.image} fill priority sizes="100vw" />
            </div>
          </Container>
        ) : null}

        <Container width="narrow" className="pb-16">
          <Prose html={renderMarkdown(String(data.body ?? ''))} className="max-w-none" />
        </Container>
      </article>

      <FaqList items={faqs} title="שאלות נפוצות" headingId="page-faq" />
      {data.showContactCta ? <ContactCta /> : null}
      <JsonLd id="ld-page" data={structured} nonce={nonce} />
    </>
  );
}
