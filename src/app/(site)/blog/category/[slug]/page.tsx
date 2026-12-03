import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { readEntry, readReferencing } from '@core/content/render';
import { requireContentType } from '@core/content/registry';
import { buildEntryMetadata } from '@core/seo/metadata';
import { breadcrumbJsonLd, entryJsonLd } from '@core/seo/jsonld';
import { JsonLd } from '@core/seo/JsonLd';
import { Container } from '@site/components/primitives';
import { Icon } from '@site/components/Icon';
import { PostList } from '@site/sections/PostList';

/**
 * A blog category: its description and the posts filed under it. A routable
 * content type — `category.route` in src/site/content-types/category.ts — so
 * publishing a category adds this page to the sitemap with no other change.
 */
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const entry = await readEntry('category', slug);
  if (!entry) return {};
  return buildEntryMetadata(requireContentType('category'), entry, `/blog/category/${slug}`);
}

export default async function CategoryPage({ params }: Params) {
  const { slug } = await params;
  const category = await readEntry('category', slug);
  if (!category) notFound();

  const posts = (await readReferencing('post', 'categories', category.id))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const path = `/blog/category/${slug}`;
  const structured = [
    await entryJsonLd(requireContentType('category'), category, path),
    breadcrumbJsonLd([
      { label: 'ראשי', href: '/' },
      { label: 'בלוג', href: '/blog' },
      { label: category.title, href: path },
    ]),
  ].filter(Boolean);

  return (
    <>
      <Container className="pb-2 pt-10 sm:pt-14">
        <nav aria-label="מיקום בעמוד" className="mb-6 text-sm text-ink-muted">
          <Link href="/blog" className="inline-flex items-center gap-1 hover:text-ink">
            <Icon name="chevron" className="rtl:rotate-180" />
            חזרה לבלוג
          </Link>
        </nav>
        <p className="text-sm font-semibold text-brand-700">קטגוריה</p>
        <h1 className="mt-1 max-w-2xl text-4xl sm:text-5xl">{category.title}</h1>
        {category.data.description ? (
          <p className="mt-3 max-w-xl text-lg text-ink-soft">{String(category.data.description)}</p>
        ) : null}
      </Container>
      {posts.length ? (
        <PostList posts={posts} featureFirst={false} />
      ) : (
        <Container className="py-16"><p className="text-lg text-ink-soft">עדיין אין כתבות בקטגוריה הזו.</p></Container>
      )}
      <JsonLd id="ld-category" data={structured} nonce={nonce} />
    </>
  );
}
