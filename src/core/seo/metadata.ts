import 'server-only';
import type { Metadata } from 'next';
import { env } from '@core/env';
import { getSiteSettings } from '@core/content/settings';
import { getPublicMedia } from '@core/media/service';
import { resolveSeoText } from './entry';
import { shareImageUrl } from './share-image';
import type { EntrySeo, PublishedEntry } from '@core/content/types';
import type { ContentTypeDefinition } from '@core/content/types';

/**
 * METADATA ENGINE.
 *
 * Every public page gets its metadata from here, so canonical URLs, Open Graph
 * data, robots directives and the title template behave identically everywhere
 * and stay editable from the admin with no redeploy.
 *
 * The rule for defaults: a page that says nothing about SEO still gets correct,
 * complete metadata derived from its content and the site settings.
 */

export interface PageMetaInput {
  title?: string;
  description?: string;
  /** Path without the origin, e.g. '/services/branding'. */
  path: string;
  image?: string | null;
  noindex?: boolean;
  canonical?: string;
  type?: 'website' | 'article';
  publishedTime?: string;
  modifiedTime?: string;
}

export function siteUrl(): string {
  return env.SITE_URL.replace(/\/$/, '');
}

export function absoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${siteUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function buildMetadata(input: PageMetaInput): Promise<Metadata> {
  const settings = await getSiteSettings();
  const seo = settings.seo ?? {};
  const business = settings.business ?? {};

  const title = input.title?.trim() || seo.defaultTitle || business.name || '';
  const description = input.description?.trim() || seo.defaultDescription || '';
  // Media settings store an id, not a public URL. Resolve brand assets once so
  // share previews and favicons never expose an internal identifier.
  const brandMediaIds = [seo.defaultShareImageUrl, settings.branding?.faviconUrl].filter(Boolean) as string[];
  const brandMedia = brandMediaIds.length ? await getPublicMedia(brandMediaIds) : new Map();
  const defaultShareImage = seo.defaultShareImageUrl
    ? brandMedia.get(seo.defaultShareImageUrl)?.url ?? ''
    : '';
  const favicon = settings.branding?.faviconUrl
    ? brandMedia.get(settings.branding.faviconUrl)?.url ?? ''
    : '';
  const path = input.path.startsWith('/') ? input.path : `/${input.path}`;
  // A page with no chosen image still shares well: fall back to the site's
  // default, and then to an image generated from the page's published title.
  // The URL names the page, not the text — see `@core/seo/share-image`.
  const image = input.image || defaultShareImage || shareImageUrl(input.title?.trim() ? path : null, title);
  const canonical = input.canonical || path;

  return {
    metadataBase: new URL(siteUrl()),
    title: seo.titleTemplate && input.title
      ? seo.titleTemplate.replace('%s', () => title).replace('{site}', () => business.name || '')
      : title,
    description,
    applicationName: business.name || undefined,
    icons: favicon ? { icon: favicon, apple: favicon } : undefined,
    alternates: { canonical },
    robots: input.noindex || seo.noindexSite
      ? { index: false, follow: false, nocache: true }
      : { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: business.name || undefined,
      locale: settings.locale?.ogLocale || 'he_IL',
      type: input.type ?? 'website',
      images: image ? [{ url: absoluteUrl(image) }] : undefined,
      ...(input.publishedTime ? { publishedTime: input.publishedTime } : {}),
      ...(input.modifiedTime ? { modifiedTime: input.modifiedTime } : {}),
    },
    twitter: {
      card: image ? 'summary_large_image' : 'summary',
      title,
      description,
      images: image ? [absoluteUrl(image)] : undefined,
    },
  };
}

/**
 * Metadata for a published entry, following the content type's SEO config:
 * an explicit SEO value wins, then the field the type points at, then the
 * entry title and a plain-text excerpt of its main text.
 */
export async function buildEntryMetadata(
  definition: ContentTypeDefinition,
  entry: PublishedEntry,
  path: string,
): Promise<Metadata> {
  const seo: EntrySeo = entry.seo ?? {};
  const text = resolveSeoText(definition, { ...entry, seo });

  let image: string | null = null;
  const imageId = text.imageId;
  if (imageId) {
    const media = await getPublicMedia([imageId]);
    image = media.get(imageId)?.url ?? null;
  }

  return buildMetadata({
    title: text.title,
    description: text.description,
    path,
    canonical: seo.canonical || undefined,
    image,
    noindex: seo.noindex,
    type: definition.seo?.structuredDataType === 'Article' ? 'article' : 'website',
    publishedTime: entry.publishedAt,
    modifiedTime: entry.updatedAt,
  });
}
