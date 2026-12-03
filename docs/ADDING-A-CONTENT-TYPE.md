# Adding a content type

> **Reference** · A worked example for the site's content model. New here? Start with the [guides](README.md).

A content type is a declaration in the site layer. The engine derives the
rest from it: the admin screens and editor, validation, drafts and
publishing, version history, preview, the admin API, SEO metadata, JSON-LD,
the sitemap and the JSON export. **No change under `src/core`, and no
database migration** — entries are stored as validated JSON.

This walkthrough adds **events** (workshops, open days) with a page each at
`/events/<slug>` and a listing at `/events`. The same steps were run against
this template and checked in the browser: the type appeared in the admin,
a published event was served at its address, and the sitemap followed the
indexing rules described at the end.

## 1. Declare the type

`src/site/content-types/event.ts`:

```ts
import type { ContentTypeDefinition } from '@core/content/types';

export const event: ContentTypeDefinition = {
  name: 'event',
  kind: 'collection',                       // or 'singleton' for exactly one entry
  label: { singular: 'אירוע', plural: 'אירועים' },
  description: 'סדנאות, מפגשים וימים פתוחים. כל אירוע מקבל עמוד משלו.',
  icon: 'calendar',
  route: { pattern: '/events/[slug]', sitemap: true, priority: 0.6, changeFrequency: 'weekly' },
  seo: { enabled: true, descriptionFrom: 'summary', structuredDataType: 'Event' },
  admin: { createLabel: 'אירוע חדש', defaultSort: { field: 'publishedAt', dir: 'desc' } },
  fields: [
    { kind: 'date', name: 'date', label: 'תאריך', required: true, width: 'half', help: 'מתי האירוע מתקיים.' },
    { kind: 'text', name: 'location', label: 'מקום', width: 'half', help: 'כתובת, או "בזום".' },
    { kind: 'textarea', name: 'summary', label: 'תקציר', required: true, rows: 2, maxLength: 220,
      help: 'שתי שורות שמסבירות למי האירוע מתאים. מופיע גם בגוגל.' },
    { kind: 'richtext', name: 'body', label: 'פרטים', rows: 10 },
  ],
};
```

Every label, help text and error is Hebrew and written for the owner. The
field kinds (`text`, `textarea`, `richtext`, `number`, `boolean`, `select`,
`multiselect`, `date`, `media`, `gallery`, `link`, `list`, `group`,
`relation`, `color`, `icon`, `slug`, `email`, `phone`, `url`, `destination`,
`json`) are defined in `src/core/content/fields.ts`. A repeated section —
like the FAQ and testimonials on the example pages — is a `list` field; see
`src/site/content-types/sections.ts`.

## 2. Register it

`src/site/content-types/index.ts` — import it and add it to the array. The
order of the array is the order of the admin sidebar.

```ts
import { event } from './event';

export const contentTypes: ContentTypeDefinition[] = [home, page, service, post, category, event, contact];
```

At this point the admin already has **אירועים** with a working editor, drafts,
publishing and version history.

## 3. Render it

The page for one entry, `src/app/(site)/events/[slug]/page.tsx`. Read through
`@core/content/render` (it serves drafts to a signed-in admin in preview and
published entries to everyone else), build metadata with
`buildEntryMetadata`, and emit JSON-LD through `JsonLd`:

```tsx
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { readEntry } from '@core/content/render';
import { requireContentType } from '@core/content/registry';
import { buildEntryMetadata } from '@core/seo/metadata';
import { breadcrumbJsonLd, entryJsonLd } from '@core/seo/jsonld';
import { JsonLd } from '@core/seo/JsonLd';
import { renderMarkdown } from '@core/security/sanitize';
import { Container, Prose } from '@site/components/primitives';

export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const entry = await readEntry('event', slug);
  return entry ? buildEntryMetadata(requireContentType('event'), entry, `/events/${slug}`) : {};
}

export default async function EventPage({ params }: Params) {
  const { slug } = await params;
  const event = await readEntry('event', slug);
  if (!event) notFound();
  const data = event.data as Record<string, string>;
  const path = `/events/${slug}`;
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const structured = [
    await entryJsonLd(requireContentType('event'), event, path),
    breadcrumbJsonLd([{ label: 'ראשי', href: '/' }, { label: event.title, href: path }]),
  ].filter(Boolean);

  return (
    <Container width="narrow" className="py-14">
      <p className="num text-sm text-ink-muted">{data.date}{data.location ? ` · ${data.location}` : ''}</p>
      <h1 className="mt-2 text-4xl">{event.title}</h1>
      <p className="mt-4 text-lg text-ink-soft">{data.summary}</p>
      {data.body ? <Prose html={renderMarkdown(data.body)} className="mt-8" /> : null}
      <JsonLd id="ld-event" data={structured} nonce={nonce} />
    </Container>
  );
}
```

Rich text is stored as Markdown and must go through `renderMarkdown` (which
sanitises). Styles are Tailwind classes with logical properties (`ms-`, `pe-`,
`text-start`) — the tests reject `ml-`, `pl-`, `text-left` and friends.

## 4. Add the listing page (for a collection with a route)

A visitor who trims `/events/<slug>` to `/events` should land on a page, and
`tests/rtl-and-rendering.test.ts` enforces it. Create
`src/app/(site)/events/page.tsx` (use `src/app/(site)/blog/page.tsx` as the
model: `readAll('event')`, `notFound()` when empty), then in
`src/site/routes.ts`:

```ts
export const staticRoutes = [/* … */ '/events'];
// The listing exists only while something is published: 404, out of the
// sitemap, and menu links to it hidden until then.
export const staticRouteListing = { /* … */ '/events': 'event' };
```

To put it in the menu, the owner adds "אירועים → /events" under Settings →
תפריטים — or you add it to `settings.navigation` in the content in code
(`src/site/content/index.ts`) and load it with `npm run content`
([CONTENT-FROM-CODE.md](CONTENT-FROM-CODE.md)).

## 5. Check

```bash
npm run site:check     # the definition, routes, forms, settings and contrast
npm run verify         # env + types + lint + tests + site:check
npm run dev
```

## What the engine does with it — and the indexing rules

| | |
|---|---|
| Admin | a sidebar entry, list with search, editor built from the fields, drafts, preview, publish/unpublish, version history and restore, delete with a warning about what links to it |
| Public page | served only once published; a draft is visible only in preview, to a signed-in admin |
| Address change | renaming the slug of a published entry adds a permanent redirect from the old address |
| SEO | title, description, canonical, Open Graph and a generated share image (`/og`), from the entry's SEO tab, then `descriptionFrom`/`imageFrom`, then the site defaults; JSON-LD of `structuredDataType` (the editor cannot change the `@type`) |
| Sitemap | the entry appears when **all** of these hold: the type has a `route` with `sitemap` not `false`; the entry is published; the entry is not marked "להסתיר את הדף מגוגל"; and the site has been launched (Settings → הופעה בגוגל, or the dashboard's launch button). Hidden entries also get `noindex` in their page head. |
| Export | included in the content JSON (the admin's ייצוא נתונים screen) |

Nothing here needs a migration. Removing a field later is safe — stored
values of removed fields are dropped on the next save; check what is
published with the dashboard's launch list ("התוכן שפורסם תקין"), which
re-validates every published entry against the current definition.
