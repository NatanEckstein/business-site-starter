import type { Metadata } from 'next';
import { readAll } from '@core/content/render';
import { buildMetadata } from '@core/seo/metadata';
import { getSiteSettings } from '@core/content/settings';
import { ServiceList } from '@site/sections/ServiceList';
import { ContactCta } from '@site/sections/ContactCta';
import { Container } from '@site/components/primitives';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { staticSeo } = await getSiteSettings();
  return buildMetadata({
    path: '/services',
    title: staticSeo.servicesTitle,
    description: staticSeo.servicesDescription,
    canonical: staticSeo.servicesCanonical || undefined,
    noindex: staticSeo.servicesNoindex,
  });
}

/**
 * The services listing. It exists only once a service is published
 * (`staticRouteListing` in src/site/routes.ts): before that it answers 404 and
 * the menu link to it is hidden, so a new site never shows an empty page.
 */
export default async function ServicesIndex() {
  const services = await readAll('service');
  if (services.length === 0) notFound();

  return (
    <>
      <Container className="pb-4 pt-14 sm:pt-20">
        <h1 className="max-w-2xl text-4xl sm:text-5xl">השירותים שלנו</h1>
      </Container>
      <ServiceList services={services} />
      <ContactCta />
    </>
  );
}
