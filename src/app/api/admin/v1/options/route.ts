import type { NextRequest } from 'next/server';
import { withAdmin } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import { allContentTypes, entryPath } from '@core/content/registry';
import { listEntries } from '@core/content/entries';
import { getSiteSettings } from '@core/content/settings';
import { contactDestinations } from '@core/admin/destinations';
import { staticRoutes } from '@site/routes';
import { intParam } from '@core/api/params';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Upper bound on how much of the site one picker response may materialise. */
const MAX_OPTIONS = 2000;

const STATIC_LABELS: Record<string, string> = {
  '/': 'עמוד הבית',
  '/services': 'רשימת השירותים',
  '/blog': 'רשימת הכתבות',
  '/contact': 'יצירת קשר',
  '/portfolio': 'תיק עבודות',
  '/cookies': 'מדיניות עוגיות',
};

export const GET = withAdmin({ scope: 'content:read' }, async (request: NextRequest) => {
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  if (kind === 'content-types') {
    return apiOk({
      options: allContentTypes().map((definition) => ({
        value: definition.name,
        label: definition.label.plural,
        detail: definition.description ?? definition.label.singular,
      })),
    });
  }
  if (kind !== 'destinations') return Errors.notFound('סוג האפשרויות');

  const search = (url.searchParams.get('search') ?? '').trim().toLocaleLowerCase('he');
  const offset = intParam(url, 'offset', { fallback: 0, max: 1_000_000 });
  const limit = intParam(url, 'limit', { fallback: 50, min: 1, max: 100 });

  const options: Array<{
    value: string;
    label: string;
    detail: string;
    kind: 'page' | 'content' | 'section' | 'contact';
    status?: string;
  }> = [];

  for (const path of staticRoutes) {
    options.push({
      value: path,
      label: STATIC_LABELS[path] ?? path,
      detail: path,
      kind: 'page',
      status: 'published',
    });
  }

  for (const definition of allContentTypes().filter((item) => Boolean(item.route))) {
    let page = 0;
    let total = 0;
    do {
      const result = await listEntries(definition.name, {
        status: 'all',
        search: search || undefined,
        limit: 200,
        offset: page * 200,
      });
      total = result.total;
      for (const entry of result.entries) {
        const path = entryPath(definition, entry.slug);
        if (!path) continue;
        options.push({
          value: path,
          label: entry.title || definition.label.singular,
          detail: `${definition.label.singular} · ${path}`,
          kind: 'content',
          status: entry.status,
        });
      }
      page += 1;
      // The picker searches and pages; it does not need every entry of every
      // routable type in one response. The ceiling keeps opening a destination
      // dropdown from reading the whole site.
    } while (page * 200 < total && options.length < MAX_OPTIONS);
  }

  options.push({ value: '#contact', label: 'מקטע יצירת קשר בדף', detail: 'גלילה למקטע יצירת הקשר באותו דף', kind: 'section' });

  // Contact actions carry the business's real details, so nobody has to
  // remember a `tel:` prefix or retype a number Site Settings already holds.
  const { contact } = await getSiteSettings();
  options.push(...contactDestinations(contact));

  const unique = [...new Map(options.map((option) => [option.value, option])).values()];
  const filtered = search
    ? unique.filter((option) => `${option.label} ${option.detail} ${option.value}`.toLocaleLowerCase('he').includes(search))
    : unique;

  return apiOk({ options: filtered.slice(offset, offset + limit), total: filtered.length });
});
