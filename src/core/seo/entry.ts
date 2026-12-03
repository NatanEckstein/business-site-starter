import { toPlainText } from '@core/security/sanitize';
import { analyzeSeo, seoScore, type SeoFinding } from './analysis';
import type { ContentTypeDefinition, EntrySeo } from '@core/content/types';

/**
 * SEO FOR A STORED ENTRY — the one place that turns an entry into the SEO
 * coach's input, and into the title and description a search engine will
 * actually be given.
 *
 * The SEO screen, the metadata engine and the AI tools all ask these questions.
 * Answering them in three places is how a page scores 90 in the admin and 60
 * when an AI looks at it, so they all call here.
 */

interface EntryLike {
  title: string;
  slug: string;
  data: Record<string, unknown>;
  seo: EntrySeo;
}

/** The visible text of an entry, as the "thin content" check reads it. */
export function entryBodyText(data: Record<string, unknown>): string {
  return toPlainText(Object.values(data).filter((value) => typeof value === 'string').join(' '));
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export interface EntrySeoReport {
  score: number;
  findings: SeoFinding[];
  /** Errors and warnings — the findings worth acting on. */
  problems: number;
  wordCount: number;
}

export function analyzeEntrySeo(entry: EntryLike, options: { otherTitles?: string[] } = {}): EntrySeoReport {
  const bodyText = entryBodyText(entry.data);
  const findings = analyzeSeo({
    title: entry.seo?.title,
    description: entry.seo?.description,
    imageId: entry.seo?.ogImageId,
    slug: entry.slug,
    pageTitle: entry.title,
    bodyText,
    otherTitles: options.otherTitles,
    noindex: entry.seo?.noindex,
  });
  return {
    score: seoScore(findings),
    findings,
    problems: findings.filter((finding) => finding.level === 'error' || finding.level === 'warning').length,
    wordCount: wordCount(bodyText),
  };
}

/**
 * What a search engine is given when the page itself says nothing: an explicit
 * SEO value wins, then the field the content type points at, then the entry's
 * own title. The metadata engine renders exactly this.
 */
export function resolveSeoText(
  definition: ContentTypeDefinition,
  entry: EntryLike,
): { title: string; description: string; imageId: string | null } {
  const fromField = (name?: string): string => {
    if (!name) return '';
    const value = entry.data[name];
    return typeof value === 'string' ? toPlainText(value, 300) : '';
  };
  const imageField = definition.seo?.imageFrom ? entry.data[definition.seo.imageFrom] : null;
  return {
    title: entry.seo?.title || fromField(definition.seo?.titleFrom) || entry.title,
    description: entry.seo?.description || fromField(definition.seo?.descriptionFrom),
    imageId: entry.seo?.ogImageId || (typeof imageField === 'string' && imageField ? imageField : null),
  };
}
