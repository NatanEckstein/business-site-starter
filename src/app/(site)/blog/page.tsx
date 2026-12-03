import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { readAll } from '@core/content/render';
import { buildMetadata } from '@core/seo/metadata';
import { getSiteSettings } from '@core/content/settings';
import { PostList } from '@site/sections/PostList';
import { Container } from '@site/components/primitives';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { staticSeo } = await getSiteSettings();
  return buildMetadata({
    path: '/blog',
    title: staticSeo.blogTitle,
    description: staticSeo.blogDescription,
    canonical: staticSeo.blogCanonical || undefined,
    noindex: staticSeo.blogNoindex,
  });
}

/**
 * The blog listing. Like `/services`, it exists only once a post is published
 * (`staticRouteListing` in src/site/routes.ts).
 */
export default async function BlogIndex() {
  const posts = await readAll('post', { sort: 'publishedAt', dir: 'desc' });
  if (posts.length === 0) notFound();

  return (
    <>
      <Container className="pb-2 pt-14 sm:pt-20">
        <h1 className="max-w-2xl text-4xl sm:text-5xl">בלוג</h1>
        <p className="mt-3 max-w-xl text-lg text-ink-soft">מדריכים, עדכונים ותשובות לשאלות שחוזרות.</p>
      </Container>
      <PostList posts={posts} />
    </>
  );
}
