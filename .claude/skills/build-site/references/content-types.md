# Content types

A content type is a declaration. From one file you get an admin section, a
validated editor, drafts and publishing, version history, preview, an admin
API resource, SEO metadata, sitemap entries and export coverage — with no
change in `src/core` and no migration. The full worked example (a type, its
page, its listing, and how the sitemap treats it) is in
`docs/ADDING-A-CONTENT-TYPE.md`.

## The declaration

```ts
import type { ContentTypeDefinition } from '@core/content/types';

export const treatment: ContentTypeDefinition = {
  name: 'treatment',                         // lowercase, stable; it is the stored type
  kind: 'collection',                        // or 'singleton': exactly one entry, not deletable
  label: { singular: 'טיפול', plural: 'טיפולים' },
  description: 'הטיפולים שהקליניקה מציעה. כל טיפול מקבל עמוד משלו.',
  icon: 'leaf',                              // a name from src/core/admin/icons.tsx
  route: { pattern: '/treatments/[slug]', sitemap: true, priority: 0.7, changeFrequency: 'monthly' },
  seo: { enabled: true, descriptionFrom: 'summary', imageFrom: 'image', structuredDataType: 'Service' },
  admin: {
    sortable: true,                          // manual order in the list, applied on the site at once
    featurable: true,                        // a "featured" switch, e.g. for the home page
    createLabel: 'טיפול חדש',
    defaultSort: { field: 'sortOrder', dir: 'asc' },
    emptyState: { title: 'אין עדיין טיפולים', body: 'כל טיפול מקבל עמוד משלו ומופיע ברשימת הטיפולים.' },
  },
  fields: [
    { kind: 'textarea', name: 'summary', label: 'תקציר', required: true, rows: 2, maxLength: 220,
      help: 'משפט או שניים על הטיפול. מופיע ברשימה ובתוצאות החיפוש.' },
    { kind: 'media', name: 'image', label: 'תמונה', sizeHint: 'לרוחב, 1600×1000 ומעלה.' },
    { kind: 'number', name: 'durationMinutes', label: 'משך (בדקות)', width: 'half' },
    { kind: 'richtext', name: 'body', label: 'תיאור מלא', rows: 14 },
  ],
};
```

Register it in `src/site/content-types/index.ts` (the array order is the
admin sidebar order) and run `npm run site:check`.

A type **with a `route`** needs a page file for one entry and, for a
collection, a listing page — listed in `staticRoutes`, and in
`staticRouteListing` if it should appear only once something is published
(`src/site/routes.ts`). A test checks both. A type **without a route** is
rendered inside other pages.

`structuredDataType` names the schema.org type of one entry (`Service`,
`Article`, `Event`, `WebPage`, `CollectionPage`, `ContactPage`…). Never
`FAQPage`: FAQs are a list field, emitted with `faqJsonLd` (below).

## Field kinds

| Kind | Stores | Use for |
|---|---|---|
| `text` | string | titles, names, short labels |
| `textarea` | string | summaries, plain multi-line text |
| `richtext` | Markdown | body copy with headings, lists and links; render with `renderMarkdown` |
| `number` | number | prices, counts, durations |
| `boolean` | boolean | show or hide a section |
| `select` / `multiselect` | string / string[] | one or several of a fixed list |
| `date` | ISO date | dates shown on the page |
| `media` / `gallery` | media id / ids | one image or file / several images; render with `SiteImage` |
| `link` | `{ label, href }` | a button or a link |
| `destination` | string | a link target chosen by name in the admin (pages, phone, WhatsApp, e-mail) |
| `list` | object[] | repeated rows: steps, FAQs, testimonials, opening hours |
| `group` | object | related fields kept together (e.g. a button's label and target) |
| `relation` | id / id[] | a link to entries of another type |
| `color`, `icon`, `slug`, `email`, `phone`, `url` | string | as named, with matching validation |
| `json` | anything | an escape hatch; explain in `help` what belongs there |

Common options: `required`, `help`, `placeholder`, `width` (`full` / `half`),
`section` (a heading in the editor), `showWhen` (show a field only when
another holds a value), `maxLength`, `recommendedLength` (a live counter),
`ltr` (a left-to-right input inside the Hebrew form).

## Repeated sections: FAQ and testimonials

FAQs and testimonials are not types of their own: they are `list` fields on
the page that shows them, so the owner edits them where they appear.

```ts
import { faqField, testimonialsField } from './sections';
fields: [ /* … */ testimonialsField(), faqField() ]
```

On the page:

```tsx
import { faqItems, testimonialItems } from '@site/content-types/sections';
const faqs = faqItems(entry.data);                 // complete items only
const testimonials = testimonialItems(entry.data); // only those marked approved
// <Testimonials items={testimonials} />  <FaqList items={faqs} />
// and in the JSON-LD: faqJsonLd(faqs.map((f) => ({ question: f.question, answer: toPlainText(f.answer) })))
```

A testimonial appears only after the owner ticks that the customer approved
it. Never add a testimonial on the owner's behalf.

## Relations

```ts
{ kind: 'relation', name: 'categories', label: 'קטגוריות', to: 'category', many: true, maxItems: 3 }
```

On the page, `readRelation(entry, 'categories')` returns the related entries in
the order chosen in the editor — published ones for visitors, working copies in
preview. `readReferencing('post', 'categories', category.id)` answers the
reverse question (the posts in a category). Both are in `@core/content/render`.

## Things that will bite you

- **Reserved names.** Field names `id`, `slug`, `title`, `status`, `seo`,
  `type`, `sortOrder`, `featured` belong to the engine, and some type names
  and route prefixes are reserved for engine paths. `site:check` says which.
- **Renaming a field loses its data.** Values are stored under the field
  name. Decide names before the owner fills the site in.
- **Removing a field is safe.** Unknown keys are dropped on the next save.
  The dashboard's launch list re-validates published entries against the
  current definition and names any that no longer pass.
- **Render every field you declare.** A field nobody renders is one the owner
  fills in and then wonders why nothing changed.
- **`maxEntries`** caps a type when the design has a fixed number of slots.

## Removing a type

1. While the type still exists, empty its list in the content declaration
   (`src/site/content/index.ts`, e.g. `service: []`) and run
   `npm run content -- replace --only <type>` against each environment: the
   entries the code created go; those the owner made are listed as protected.
   Then remove the key and the menu links to the type's pages there.
2. Delete its file and its entry in `index.ts`.
3. Delete its page files and its entries in `src/site/routes.ts`.
4. Remove any section that renders it.
5. `npm run verify && npm run build`

Rows left in the database stay harmless and unreachable; the loader cannot
remove entries of a type that no longer exists.
