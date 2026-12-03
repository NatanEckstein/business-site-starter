import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { env } from '@core/env';
import { getForm } from '@core/forms/registry';
import { prepareForm } from '@core/forms/result';
import { buildMetadata } from '@core/seo/metadata';
import { SiteForm } from '@site/components/SiteForm';

/**
 * A FORM ON A PAGE OF ITS OWN, FOR THE BROWSER SUITE.
 *
 * Renders any registered form — the site's, or the reference form that asks
 * for every field kind (`@core/forms/reference`) — with the same component,
 * the same render token and the same answer to a submission without
 * JavaScript as a page of the site. It belongs to the core, not to the site:
 * it exists only when `QA_FIXTURES=on` outside production, answers 404
 * otherwise, and is never in the sitemap.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const { key } = await params;
  return buildMetadata({ path: `/qa/forms/${key}`, title: 'בדיקת טופס', noindex: true });
}

export default async function FormQaPage({ params }: { params: Promise<{ key: string }> }) {
  if (!env.qaFixtures) notFound();
  const { key } = await params;
  if (!getForm(key)) notFound();
  const props = await prepareForm(key);

  return (
    <main id="main" className="mx-auto w-full max-w-3xl px-5 py-14 sm:px-8">
      <h1 className="text-3xl">{props.form.label}</h1>
      {props.form.description ? <p className="mt-3 text-ink-soft">{props.form.description}</p> : null}
      <div className="mt-8">
        <SiteForm {...props} />
      </div>
    </main>
  );
}
