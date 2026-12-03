import 'server-only';
import { getSiteSettings } from '@core/content/settings';
import { getPublicMedia } from '@core/media/service';
import { toPlainText } from '@core/security/sanitize';
import { absoluteUrl, siteUrl } from './metadata';
import type { ContentTypeDefinition, PublishedEntry } from '@core/content/types';

/**
 * Structured data. Only facts that are actually visible on the page are
 * emitted — inventing ratings, prices or opening hours to win a rich result is
 * both dishonest and a penalty risk.
 */

type Json = Record<string, unknown>;

/**
 * Serialise structured data for a `<script type="application/ld+json">` body.
 *
 * The three characters escaped below are the ones an HTML parser acts on inside
 * a script element: `<` starts `</script` and `<!--`, `>` closes them, and `&`
 * begins an entity. Escaping them as `\uXXXX` keeps the JSON byte-for-byte
 * valid — a consumer parses exactly the same object — while leaving nothing an
 * HTML parser will treat as markup. U+2028 and U+2029 follow because they are
 * legal in JSON strings and illegal in JavaScript source.
 *
 * Returns an empty string for data that has nothing to say, so a page can omit
 * the tag rather than emit `null`.
 */
export function jsonLdHtml(data: unknown): string {
  if (data == null) return '';
  if (Array.isArray(data) && data.length === 0) return '';
  const json = JSON.stringify(data);
  if (!json || json === 'null') return '';
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function clean(value: Json): Json {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)),
  );
}

/** The business itself. Emitted once, in the root layout. */
export async function organizationJsonLd(): Promise<Json> {
  const settings = await getSiteSettings();
  const business = settings.business ?? {};
  const contact = settings.contact ?? {};
  const social = settings.social ?? {};
  // The logo and share-image settings hold media ids, not addresses. Only an
  // id that resolves to a published file becomes a URL; anything else is left
  // out rather than emitted as a link to nowhere.
  const brandMedia = await getPublicMedia([business.logoUrl, settings.seo?.defaultShareImageUrl].filter(Boolean) as string[]);
  const logo = business.logoUrl ? brandMedia.get(business.logoUrl)?.url : undefined;
  const image = settings.seo?.defaultShareImageUrl ? brandMedia.get(settings.seo.defaultShareImageUrl)?.url : undefined;
  const address = clean({
    '@type': 'PostalAddress',
    streetAddress: contact.street,
    addressLocality: contact.city,
    postalCode: contact.postalCode,
    addressCountry: contact.countryCode || 'IL',
  });

  return clean({
    '@context': 'https://schema.org',
    '@type': business.schemaType || 'LocalBusiness',
    '@id': `${siteUrl()}/#business`,
    name: business.name,
    legalName: business.legalName || undefined,
    description: business.shortDescription,
    url: siteUrl(),
    telephone: contact.phone,
    email: contact.email,
    logo: logo ? absoluteUrl(logo) : undefined,
    image: image ? absoluteUrl(image) : undefined,
    address: Object.keys(address).length > 1 ? address : undefined,
    areaServed: business.areaServed || undefined,
    sameAs: Object.values(social).filter((v): v is string => typeof v === 'string' && v.startsWith('http')),
  });
}

export async function websiteJsonLd(): Promise<Json> {
  const settings = await getSiteSettings();
  return clean({
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${siteUrl()}/#website`,
    name: settings.business?.name,
    url: siteUrl(),
    inLanguage: settings.locale?.language || 'he-IL',
    publisher: { '@id': `${siteUrl()}/#business` },
  });
}

export function breadcrumbJsonLd(trail: Array<{ label: string; href: string }>): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.label,
      item: absoluteUrl(item.href),
    })),
  };
}

/** Structured data for one entry, driven by its type's `structuredDataType`. */
export async function entryJsonLd(
  definition: ContentTypeDefinition,
  entry: PublishedEntry,
  path: string,
): Promise<Json | null> {
  const schemaType = definition.seo?.structuredDataType;
  if (!schemaType) return null;
  const settings = await getSiteSettings();

  const description = entry.seo?.description
    || (definition.seo?.descriptionFrom ? toPlainText(String(entry.data[definition.seo.descriptionFrom] ?? ''), 300) : '');

  const base: Json = {
    '@context': 'https://schema.org',
    '@type': schemaType,
    name: entry.title,
    headline: schemaType === 'Article' || schemaType === 'BlogPosting' ? entry.title : undefined,
    description: description || undefined,
    url: absoluteUrl(path),
    inLanguage: settings.locale?.language || 'he-IL',
  };

  if (schemaType === 'Article' || schemaType === 'BlogPosting') {
    base.datePublished = entry.publishedAt;
    base.dateModified = entry.updatedAt;
    base.publisher = { '@id': `${siteUrl()}/#business` };
    base.mainEntityOfPage = absoluteUrl(path);
  }
  if (schemaType === 'Service' || schemaType === 'Product') {
    base.provider = { '@id': `${siteUrl()}/#business` };
  }

  // Anything the editor added by hand wins, so a specific page can express
  // something the generic rules cannot — except what the object *is*: the
  // type and the vocabulary stay the ones the content type declares.
  return clean({ ...base, ...(entry.seo?.structuredData ?? {}), '@context': base['@context'], '@type': base['@type'] });
}

/** FAQ rich result. Pass only questions that are visible on the page. */
export function faqJsonLd(items: Array<{ question: string; answer: string }>): Json | null {
  if (items.length === 0) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: toPlainText(item.answer, 1200) },
    })),
  };
}
