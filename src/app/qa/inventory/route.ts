import { NextResponse } from 'next/server';
import { env } from '@core/env';
import { allPublishedRoutes } from '@core/content/entries';
import { allContentTypes } from '@core/content/registry';
import { walkFields } from '@core/content/fields';
import { allForms } from '@core/forms/registry';
import { staticRoutes, staticRouteListing } from '@site/routes';

/**
 * WHAT THE SITE HAS, FOR THE BROWSER SUITE.
 *
 * The accessibility checks find pages by following links and reading the
 * sitemap, but a site that is not launched yet has an empty sitemap, and a
 * published page nothing links to is still a public page. This answers with
 * every address the site publishes — noindex pages included — every content
 * type with its route and field kinds, and every form, so nothing is missed.
 *
 * Like the reference form beside it, it belongs to the engine and exists only
 * when `QA_FIXTURES=on` outside production; anywhere else it is a 404, and it
 * is never in the sitemap. It lists only what is already public.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!env.qaFixtures) return new NextResponse(null, { status: 404 });

  const types = allContentTypes().map((definition) => {
    const kinds = new Set<string>();
    walkFields(definition.fields, (field) => kinds.add(field.kind));
    return { name: definition.name, kind: definition.kind, pattern: definition.route?.pattern ?? null, fieldKinds: [...kinds].sort() };
  });
  const entries = (await allPublishedRoutes({ includeHidden: true })).map(({ path, type }) => ({ path, type }));

  return NextResponse.json(
    { staticRoutes, listings: staticRouteListing, types, entries, forms: allForms().map((form) => form.key) },
    { headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } },
  );
}
