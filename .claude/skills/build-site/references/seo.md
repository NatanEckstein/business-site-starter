# SEO

The engine handles the mechanics. You handle the judgement.

## What is automatic

- Title, description, canonical URL, robots, Open Graph and Twitter tags on
  every page that calls `buildMetadata` / `buildEntryMetadata`
  (`@core/seo/metadata`): the entry's SEO tab first, then the type's
  `descriptionFrom` / `imageFrom`, then the site defaults in Settings.
- A generated 1200×630 share image at `/og` from the page's published title
  and the brand colour, when no image was chosen — in the fonts listed in
  `theme.fonts.shareImage` (`src/site/theme/tokens.ts`) and laid out in the
  site's writing direction. Hebrew, English and Arabic are drawn from bundled
  fonts; see the build skill, step 4, to change them.
- `sitemap.xml`, built per request from the content registry and
  `src/site/routes.ts`: a published entry of a routable type appears by
  itself; entries marked "להסתיר את הדף מגוגל" and empty listings do not.
- `robots.txt`, which blocks everything while the site is not launched.
- A permanent redirect whenever a published entry's address changes.
- Organisation and WebSite structured data in the site layout.

## What is yours

**A distinct, honest title and description for every page with its own
address.** The editor's "הופעה בגוגל" tab shows a Google preview, the share
card, a character counter and findings in Hebrew.

- Title: 30–60 characters. Lead with what is offered, then the place or the
  business: `עיצוב גינות בירושלים · שם העסק`.
- Description: 70–155 characters, what the visitor gets, in their words. It
  does not affect ranking; it affects whether anyone clicks.
- A fixed page whose title lives in Settings (the services and blog listings)
  is listed in `staticRouteTitleSetting` in `src/site/routes.ts`, so its share
  card uses that title.

**A share image.** A real photograph of the work beats the generated card;
upload one where you have it.

**Structured data that matches the page.**

- Per type: `structuredDataType` on the content type (`Service`, `Article`,
  `Event`, `WebPage`…), emitted by `entryJsonLd`.
- FAQs: `faqJsonLd(items)` with the items shown on that page (the `faqs` list
  field). **Never** set `FAQPage` as a type's `structuredDataType` — it would
  produce an FAQ object with no questions.
- Breadcrumbs: `breadcrumbJsonLd`.
- Always render through `<JsonLd id=… data=[…] nonce={nonce} />`
  (`@core/seo/JsonLd`), which serialises safely and carries the CSP nonce.
  Never a raw `<script>` and never `next/script`.
- Never emit a rating, a price or an opening time that is not visible on the
  page.

**Local signals**, for a business that serves an area: the city and
`areaServed` in Settings, and a page per area only when each has genuinely
different content.

## Launch

A new site starts hidden from search engines. When it is ready:

1. Open the dashboard. The **מוכנות להשקה** card lists what is still open:
   business details and a way to reach the business, a published home page,
   published content that still validates, a working form, no open
   deployment errors. The server refuses to launch while any of these is open.
2. Open **קידום בגוגל** and work the list of pages that need attention.
3. Press **השקת האתר**. Check `/robots.txt` and `/sitemap.xml`.
4. Add the Search Console verification code in Settings → הופעה בגוגל, and
   submit the sitemap in Search Console.

## Redirects

Changing the address of a published entry creates the redirect automatically.
Add others in **קידום בגוגל → הפניות כתובות** — especially when replacing an
older site: every old address that had traffic needs a destination.
