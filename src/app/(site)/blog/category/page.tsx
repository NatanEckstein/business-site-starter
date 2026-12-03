import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { readAll } from '@core/content/render';
import { buildMetadata } from '@core/seo/metadata';
import { Container } from '@site/components/primitives';

/**
 * Every blog category. Exists only once a category is published
 * (`staticRouteListing` in src/site/routes.ts), so a visitor who trims
 * `/blog/category/<name>` from the address lands on a page, not a 404.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return buildMetadata({ path: '/blog/category', title: 'קטגוריות בבלוג' });
}

export default async function CategoriesIndex() {
  const categories = await readAll('category', { sort: 'title', dir: 'asc' });
  if (categories.length === 0) notFound();

  return (
    <Container className="py-14 sm:py-20">
      <h1 className="text-4xl sm:text-5xl">קטגוריות בבלוג</h1>
      <ul className="mt-8 grid gap-4 sm:grid-cols-2">
        {categories.map((category) => (
          <li key={category.id} className="rounded-lg border border-line bg-surface p-5">
            <Link href={`/blog/category/${category.slug}`} className="text-xl font-semibold text-ink hover:text-brand-700">
              {category.title}
            </Link>
            {category.data.description ? <p className="mt-2 leading-relaxed text-ink-soft">{String(category.data.description)}</p> : null}
          </li>
        ))}
      </ul>
    </Container>
  );
}
