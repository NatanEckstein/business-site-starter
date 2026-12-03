import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { readEntry } from '@core/content/render';
import { requireContentType } from '@core/content/registry';
import { getSiteSettings } from '@core/content/settings';
import { buildEntryMetadata, buildMetadata } from '@core/seo/metadata';
import { breadcrumbJsonLd, entryJsonLd } from '@core/seo/jsonld';
import { JsonLd } from '@core/seo/JsonLd';
import { renderMarkdown } from '@core/security/sanitize';
import { Container, Prose } from '@site/components/primitives';
import { AccessibilityStatementDetails, AccessibilityStatus } from '@site/sections/AccessibilityStatement';
import { STATEMENT_BODY, STATEMENT_LEAD, STATEMENT_PATH, STATEMENT_TITLE } from '@site/accessibility-statement';

/**
 * The accessibility statement.
 *
 * A designed page rather than the generic one, so it exists on every site
 * whether or not a page was written for it. The text comes from the `page`
 * entry with the slug `accessibility` when there is one — the owner edits and
 * publishes it like any page, and a page created by the starter seed on an
 * older site keeps showing exactly as written. Under it come the parts built
 * from Settings → נגישות: the assessment status, the measures in the site,
 * known limitations and, at the bottom, the accessibility contact.
 */

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const entry = await readEntry('page', 'accessibility');
  if (entry) return buildEntryMetadata(requireContentType('page'), entry, STATEMENT_PATH);
  return buildMetadata({ path: STATEMENT_PATH, title: STATEMENT_TITLE, description: STATEMENT_LEAD });
}

export default async function AccessibilityStatementPage() {
  const [entry, settings] = await Promise.all([readEntry('page', 'accessibility'), getSiteSettings()]);
  const data = (entry?.data ?? {}) as Record<string, unknown>;
  const title = entry?.title || STATEMENT_TITLE;
  const lead = typeof data.lead === 'string' && data.lead.trim() ? data.lead : entry ? '' : STATEMENT_LEAD;
  const body = entry ? String(data.body ?? '') : STATEMENT_BODY;
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const structured = [
    entry ? await entryJsonLd(requireContentType('page'), entry, STATEMENT_PATH) : null,
    breadcrumbJsonLd([{ label: 'ראשי', href: '/' }, { label: title, href: STATEMENT_PATH }]),
  ].filter(Boolean);

  return (
    <>
      <article>
        <Container width="narrow" className="pb-16 pt-14 sm:pt-20">
          <h1 className="text-4xl sm:text-5xl">{title}</h1>
          {lead ? <p className="mt-4 text-xl leading-relaxed text-ink-soft">{lead}</p> : null}
          <AccessibilityStatus settings={settings} />
          {body.trim() ? <Prose html={renderMarkdown(body)} className="mt-10 max-w-none" /> : null}
          <AccessibilityStatementDetails settings={settings} updatedAt={entry?.updatedAt} />
        </Container>
      </article>
      <JsonLd id="ld-page" data={structured} nonce={nonce} />
    </>
  );
}
