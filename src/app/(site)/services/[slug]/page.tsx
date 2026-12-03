import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { readEntry } from '@core/content/render';
import { requireContentType } from '@core/content/registry';
import { buildEntryMetadata } from '@core/seo/metadata';
import { breadcrumbJsonLd, entryJsonLd, faqJsonLd } from '@core/seo/jsonld';
import { JsonLd } from '@core/seo/JsonLd';
import { renderMarkdown, toPlainText } from '@core/security/sanitize';
import { faqItems, testimonialItems } from '@site/content-types/sections';
import { Container, Prose, ActionLink } from '@site/components/primitives';
import { SiteImage } from '@site/components/SiteImage';
import { Icon } from '@site/components/Icon';
import { FaqList } from '@site/sections/FaqList';
import { Testimonials } from '@site/sections/Testimonials';
import { ContactCta } from '@site/sections/ContactCta';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const entry = await readEntry('service', slug);
  if (!entry) return {};
  return buildEntryMetadata(requireContentType('service'), entry, `/services/${slug}`);
}

export default async function ServicePage({ params }: Params) {
  const { slug } = await params;
  const service = await readEntry('service', slug);
  if (!service) notFound();

  const data = service.data as Record<string, any>;
  const faqs = faqItems(data);
  const testimonials = testimonialItems(data);
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  const path = `/services/${slug}`;
  const structured = [
    await entryJsonLd(requireContentType('service'), service, path),
    breadcrumbJsonLd([
      { label: 'ראשי', href: '/' },
      { label: 'שירותים', href: '/services' },
      { label: service.title, href: path },
    ]),
    faqJsonLd(faqs.map((f) => ({ question: f.question, answer: toPlainText(f.answer) }))),
  ].filter(Boolean);

  const includes: Array<{ text: string }> = Array.isArray(data.includes) ? data.includes : [];
  const steps: Array<{ title: string; body?: string }> = Array.isArray(data.steps) ? data.steps : [];

  return (
    <>
      <Container className="pt-8">
        <nav aria-label="מיקום בעמוד" className="text-sm text-ink-muted">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li><Link href="/" className="hover:text-ink">ראשי</Link></li>
            <li aria-hidden>›</li>
            <li><Link href="/services" className="hover:text-ink">שירותים</Link></li>
            <li aria-hidden>›</li>
            <li aria-current="page" className="text-ink">{service.title}</li>
          </ol>
        </nav>
      </Container>

      <header className="border-b border-line bg-surface">
        <Container className="grid items-start gap-10 py-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16">
          <div>
            <h1 className="text-4xl sm:text-5xl">{service.title}</h1>
            {data.summary ? <p className="mt-4 max-w-xl text-lg leading-relaxed text-ink-soft">{data.summary}</p> : null}
            {data.priceNote ? (
              <p className="mt-5 inline-flex items-center gap-2 rounded bg-surface-alt px-3.5 py-2 text-sm font-medium text-ink">
                <Icon name="spark" className="text-brand-600" />
                {data.priceNote}
              </p>
            ) : null}
            {data.cta?.label ? (
              <div className="mt-7">
                <ActionLink href={data.cta.href || '/contact'} icon="arrow">
                  {data.cta.label}
                </ActionLink>
              </div>
            ) : null}
          </div>

          {data.image ? (
            <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-surface-sunken">
              <SiteImage mediaId={data.image} fill priority sizes="(max-width: 1024px) 100vw, 45vw" />
            </div>
          ) : null}
        </Container>
      </header>

      <Container className="grid gap-12 py-section lg:grid-cols-[1.4fr_0.6fr] lg:gap-16">
        <div>
          {data.body ? <Prose html={renderMarkdown(String(data.body))} /> : null}

          {steps.length > 0 ? (
            <section className="mt-12">
              <h2 className="text-2xl">איך זה עובד</h2>
              <ol className="mt-6 space-y-6">
                {steps.map((step, index) => (
                  <li key={step.title} className="grid grid-cols-[auto_1fr] gap-4">
                    <span className="num mt-0.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">
                      {index + 1}
                    </span>
                    <div>
                      <h3 className="text-lg font-semibold text-ink">{step.title}</h3>
                      {step.body ? <p className="mt-1 leading-relaxed text-ink-soft">{step.body}</p> : null}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </div>

        {includes.length > 0 ? (
          <aside className="h-fit rounded-lg border border-line bg-surface-alt p-6 lg:sticky lg:top-24">
            <h2 className="text-lg font-semibold text-ink">מה כלול</h2>
            <ul className="mt-4 space-y-2.5">
              {includes.map((item) => (
                <li key={item.text} className="flex items-start gap-2.5 leading-relaxed text-ink-soft">
                  <Icon name="check" className="mt-1 shrink-0 text-success" />
                  <span>{item.text}</span>
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
      </Container>

      <Testimonials items={testimonials} title="לקוחות שהשתמשו בשירות" headingId="service-testimonials" />
      <FaqList items={faqs} title="שאלות נפוצות" headingId="service-faq" />
      <ContactCta />

      <JsonLd id="ld-service" data={structured} nonce={nonce} />
    </>
  );
}
