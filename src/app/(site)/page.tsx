import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { readList, readSingleton } from '@core/content/render';
import { getContentType, requireContentType } from '@core/content/registry';
import { buildEntryMetadata, buildMetadata } from '@core/seo/metadata';
import { renderMarkdown, toPlainText } from '@core/security/sanitize';
import { entryJsonLd, faqJsonLd } from '@core/seo/jsonld';
import { JsonLd } from '@core/seo/JsonLd';
import { faqItems, testimonialItems } from '@site/content-types/sections';
import { FaqList } from '@site/sections/FaqList';
import { Container, Prose, SectionHeading } from '@site/components/primitives';
import { Hero } from '@site/sections/Hero';
import { Highlights } from '@site/sections/Highlights';
import { ServiceList } from '@site/sections/ServiceList';
import { Testimonials } from '@site/sections/Testimonials';
import { ContactCta } from '@site/sections/ContactCta';
import { PostList } from '@site/sections/PostList';

/**
 * HOME.
 *
 * This is a designed page, not a block builder: the order and shape of the
 * sections are decided here in JSX, while the words and images come from the
 * `home` singleton so the owner can edit them. Rearranging, replacing or
 * removing a section is an ordinary code change in the site layer.
 */

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const entry = await readSingleton('home');
  const definition = getContentType('home');
  if (!entry || !definition) return buildMetadata({ path: '/' });
  return buildEntryMetadata(definition, entry, '/');
}

export default async function HomePage() {
  const home = await readSingleton('home');
  const data = (home?.data ?? {}) as Record<string, any>;

  const [services, posts] = await Promise.all([
    data.showServices !== false ? readList('service', { featured: true, limit: 6 }) : Promise.resolve([]),
    data.showPosts ? readList('post', { limit: 3, sort: 'publishedAt', dir: 'desc' }) : Promise.resolve([]),
  ]);
  const testimonials = testimonialItems(data);
  const faqs = faqItems(data);

  // Fall back to all services when nothing has been marked as featured yet —
  // an empty section on a fresh site is worse than showing everything.
  const shownServices = services.length > 0 ? services : data.showServices !== false ? await readList('service', { limit: 6 }) : [];

  if (!home) return <EmptyHome />;
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const structured = [
    await entryJsonLd(requireContentType('home'), home, '/'),
    faqJsonLd(faqs.map((f) => ({ question: f.question, answer: toPlainText(f.answer) }))),
  ].filter(Boolean);

  return (
    <>
      <Hero
        kicker={data.heroKicker}
        title={data.heroTitle || home.title}
        lead={data.heroLead}
        imageId={data.heroImage}
        primary={data.primaryCta}
        secondary={data.secondaryCta}
      />

      {data.introTitle || data.introBody ? (
        <section className="border-b border-line bg-surface py-section">
          <Container className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
            {data.introTitle ? <SectionHeading title={data.introTitle} level={2} /> : <div />}
            {data.introBody ? <Prose html={renderMarkdown(String(data.introBody))} /> : null}
          </Container>
        </section>
      ) : null}

      <Highlights items={Array.isArray(data.highlights) ? data.highlights : []} />

      <ServiceList
        services={shownServices}
        title={data.servicesTitle || 'מה אנחנו עושים'}
        headingId="home-services"
      />

      <Testimonials items={testimonials} title={String(data.testimonialsTitle || 'מה לקוחות אומרים')} headingId="home-testimonials" />

      <PostList posts={posts} title={String(data.postsTitle || 'מהבלוג')} headingId="home-posts" />

      <FaqList items={faqs} title={String(data.faqTitle || 'שאלות נפוצות')} headingId="home-faq" />

      <ContactCta title={data.closingTitle} body={data.closingBody} />
      <JsonLd id="ld-home" data={structured} nonce={nonce} />
    </>
  );
}

/** Shown on a brand-new clone before any content has been published. */
function EmptyHome() {
  return (
    <Container className="py-24">
      <h1 className="text-3xl">האתר מוכן לתוכן</h1>
      <p className="mt-4 max-w-prose text-lg leading-relaxed text-ink-soft">
        עדיין לא פורסם תוכן לדף הבית. היכנס לממשק הניהול בכתובת <code className="num">/admin</code>,
        מלא את דף הבית ולחץ על ״פרסום״.
      </p>
    </Container>
  );
}
