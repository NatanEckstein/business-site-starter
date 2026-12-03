import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { headers } from 'next/headers';
import { readEntry, readList, readRelation } from '@core/content/render';
import { requireContentType } from '@core/content/registry';
import { buildEntryMetadata } from '@core/seo/metadata';
import { breadcrumbJsonLd, entryJsonLd } from '@core/seo/jsonld';
import { JsonLd } from '@core/seo/JsonLd';
import { renderMarkdown } from '@core/security/sanitize';
import { Container, Prose } from '@site/components/primitives';
import { SiteImage } from '@site/components/SiteImage';
import { ContactCta } from '@site/sections/ContactCta';
import { Icon } from '@site/components/Icon';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const entry = await readEntry('post', slug);
  if (!entry) return {};
  return buildEntryMetadata(requireContentType('post'), entry, `/blog/${slug}`);
}

export default async function PostPage({ params }: Params) {
  const { slug } = await params;
  const post = await readEntry('post', slug);
  if (!post) notFound();

  const data = post.data as Record<string, any>;
  const path = `/blog/${slug}`;
  const date = String(data.displayDate ?? '') || post.publishedAt.slice(0, 10);
  const [related, more, categories] = await Promise.all([
    readRelation(post, 'relatedService'),
    readList('post', { limit: 4, sort: 'publishedAt', dir: 'desc' }),
    readRelation(post, 'categories'),
  ]);
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  const structured = [
    await entryJsonLd(requireContentType('post'), post, path),
    breadcrumbJsonLd([
      { label: 'ראשי', href: '/' },
      { label: 'בלוג', href: '/blog' },
      { label: post.title, href: path },
    ]),
  ].filter(Boolean);

  return (
    <>
      <article>
        <Container width="narrow" className="pt-10">
          <nav aria-label="מיקום בעמוד" className="mb-6 text-sm text-ink-muted">
            <Link href="/blog" className="inline-flex items-center gap-1 hover:text-ink">
              <Icon name="chevron" className="rtl:rotate-180" />
              חזרה לבלוג
            </Link>
          </nav>

          <time dateTime={date} className="num text-sm text-ink-muted">
            {new Date(date).toLocaleDateString('he-IL', { year: 'numeric', month: 'long', day: 'numeric' })}
          </time>
          <h1 className="mt-2 text-4xl leading-tight sm:text-5xl">{post.title}</h1>
          {data.excerpt ? <p className="mt-4 text-xl leading-relaxed text-ink-soft">{data.excerpt}</p> : null}
          {categories.length ? (
            <ul aria-label="קטגוריות" className="mt-4 flex flex-wrap gap-2">
              {categories.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/blog/category/${item.slug}`}
                    className="inline-block rounded-pill border border-line px-2.5 py-1 text-xs text-ink-muted transition-colors hover:border-brand-600 hover:text-ink"
                  >
                    {item.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </Container>

        {data.cover ? (
          <Container className="mt-8">
            <div className="relative aspect-[16/9] overflow-hidden rounded-lg bg-surface-sunken">
              <SiteImage mediaId={data.cover} fill priority sizes="100vw" />
            </div>
          </Container>
        ) : null}

        <Container width="narrow" className="py-12">
          <Prose html={renderMarkdown(String(data.body ?? ''))} className="max-w-none" />

          {related.length > 0 ? (
            <aside className="mt-12 rounded-lg border border-line bg-surface-alt p-6">
              <p className="text-sm font-semibold text-ink-muted">קשור לשירות</p>
              {related.map((service) => (
                <p key={service.id} className="mt-2">
                  <Link href={`/services/${service.slug}`} className="text-xl font-semibold text-brand-700 hover:text-brand-800">
                    {service.title}
                  </Link>
                  <span className="mt-1 block leading-relaxed text-ink-soft">{String(service.data.summary ?? '')}</span>
                </p>
              ))}
            </aside>
          ) : null}
        </Container>
      </article>

      {more.filter((p) => p.id !== post.id).length > 0 ? (
        <section className="border-t border-line bg-surface py-section-tight" aria-labelledby="more-posts">
          <Container>
            <h2 id="more-posts" className="mb-6 text-2xl">עוד בבלוג</h2>
            <ul className="grid gap-6 sm:grid-cols-3">
              {more.filter((p) => p.id !== post.id).slice(0, 3).map((item) => (
                <li key={item.id} className="border-t border-line pt-4">
                  <Link href={`/blog/${item.slug}`} className="font-semibold text-ink hover:text-brand-700">
                    {item.title}
                  </Link>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{String(item.data.excerpt ?? '')}</p>
                </li>
              ))}
            </ul>
          </Container>
        </section>
      ) : null}

      <ContactCta />
      <JsonLd id="ld-post" data={structured} nonce={nonce} />
    </>
  );
}
