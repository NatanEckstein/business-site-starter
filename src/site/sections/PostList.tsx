import Link from 'next/link';
import { Container, SectionHeading } from '@site/components/primitives';
import { SiteImage } from '@site/components/SiteImage';
import type { PublishedEntry } from '@core/content/types';

/**
 * Article list. The first item is given more room when there are several, so
 * the page has a focal point instead of an even grid of equal-weight cards.
 */
export function PostList({ posts, title, lead, headingId, featureFirst = true }: {
  posts: PublishedEntry[];
  title?: string;
  lead?: string;
  headingId?: string;
  featureFirst?: boolean;
}) {
  if (posts.length === 0) return null;
  const [first, ...rest] = posts;
  const feature = featureFirst && posts.length > 2 ? first : null;
  const remaining = feature ? rest : posts;
  // Subsections of the section title, or of the page's <h1> when there is none.
  const level = title ? 3 : 2;

  return (
    <section className="bg-surface py-section" aria-labelledby={headingId}>
      <Container>
        {title ? <SectionHeading id={headingId} title={title} lead={lead} className="mb-10" /> : null}

        {feature ? <PostCard post={feature} level={level} featured /> : null}

        <ul className={`grid gap-8 ${feature ? 'mt-10 border-t border-line pt-10' : ''} sm:grid-cols-2 lg:grid-cols-3`}>
          {remaining.map((post) => (
            <li key={post.id}>
              <PostCard post={post} level={level} />
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}

function PostCard({ post, level, featured = false }: { post: PublishedEntry; level: 2 | 3; featured?: boolean }) {
  const Heading = level === 2 ? 'h2' : 'h3';
  const cover = post.data.cover as string | null;
  const date = String(post.data.displayDate ?? '') || post.publishedAt.slice(0, 10);

  return (
    <article className={featured ? 'grid items-center gap-8 md:grid-cols-2' : ''}>
      {cover ? (
        <Link href={`/blog/${post.slug}`} className="block" tabIndex={-1} aria-hidden>
          <div className={`relative overflow-hidden rounded bg-surface-sunken ${featured ? 'aspect-[16/10]' : 'aspect-[16/10]'}`}>
            <SiteImage mediaId={cover} decorative fill sizes={featured ? '(max-width: 768px) 100vw, 50vw' : '(max-width: 640px) 100vw, 33vw'} />
          </div>
        </Link>
      ) : null}
      <div className={cover && !featured ? 'mt-4' : ''}>
        <time dateTime={date} className="num text-sm text-ink-muted">
          {new Date(date).toLocaleDateString('he-IL', { year: 'numeric', month: 'long', day: 'numeric' })}
        </time>
        <Heading className={`mt-1.5 font-semibold text-ink ${featured ? 'text-2xl sm:text-3xl' : 'text-lg'}`}>
          <Link href={`/blog/${post.slug}`} className="transition-colors hover:text-brand-700">
            {post.title}
          </Link>
        </Heading>
        <p className="mt-2 leading-relaxed text-ink-soft">{String(post.data.excerpt ?? '')}</p>
      </div>
    </article>
  );
}
