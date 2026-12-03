# Core boundaries

> **Advanced** · Read it before changing anything under `src/core`. All documents: [docs/README.md](README.md).

The engine (`src/core` and the engine-owned routes) is what keeps working
whatever a site does with its design and content. A change there either has to
be carried into every future site built from the template, or becomes a
difference between them. So site work has a designed place, and the engine is
changed only for a real gap or a real bug.

## Do not edit when building a site

| Path | Why |
|---|---|
| `src/core/**` | The engine. Site work has a designed place; see below. |
| `src/app/admin/**` | The admin is a product the owner uses after hand-over. |
| `src/app/api/**` | Endpoint contracts: forms, admin API, cron, health, media, preview. |
| `src/app/og/**`, `src/app/sitemap.ts`, `src/app/robots.ts` | Share images and search-engine files, generated from the registry and Settings. |
| `src/app/qa/**` | The reference form and the page inventory for the browser suite. Answer 404 unless `QA_FIXTURES=on`, and never in production. |
| `src/proxy.ts` | Security headers, CSP nonce, redirects. |
| `src/core/db/**`, `scripts/db/**` | Schema and migrations affect every deployment. |
| `tests/**` (engine suites) | They encode the guarantees. Add tests; never weaken them. They run against `tests/fixtures/reference-site`, not your site, so customising the site never breaks them. The exception: browser journeys that walk the example site's pages are pointed at your own when you replace them, proving the same behaviour ([TESTING.md](TESTING.md#when-your-site-replaces-the-example)) |

## Edit freely

| Path | What lives there |
|---|---|
| `src/site/content-types/**` | What this site holds; `sections.ts` holds the reusable FAQ and testimonial fields |
| `src/site/forms.ts` | What visitors can send |
| `src/site/settings.ts` | Business settings, defaults, setup rules, the settings form |
| `src/site/routes.ts` | File-based routes, listing rules, per-route SEO settings |
| `src/site/theme/**` | Colours, typography, spacing, motion, the share image's fonts (`fonts.shareImage`); `contrast.ts` lists the pairs to measure |
| `src/site/components/**` | Presentation primitives. `SiteForm.tsx` may be redrawn; keep its form contract — `method="post"` to `/api/forms/<key>`, the hidden platform fields, a `name` on every control, the result ids — or the form stops working without JavaScript |
| `src/site/sections/**` | Page sections |
| `src/app/(site)/**` | Public pages |
| `src/site/accessibility-checks.ts` | What the accessibility checks cannot find out alone: extra addresses, skipped templates, accepted exceptions — each with its reason. Read by the tests and `site:check`, never by the engine |
| `src/styles/globals.css`, `src/styles/fonts.css` | Global styling and webfonts |
| `src/site/content/**` | This site's content in code — entries, single pages, settings, menus, files — and the example site (`demo.ts`); loaded with `npm run content` (`docs/CONTENT-FROM-CODE.md`) |
| `scripts/db-seed.ts` | The one-time first load of that content (each layer once per database) |

## What the core reads from the site layer

Exactly four declarations, and nothing else:

| Module | What the engine takes from it |
|---|---|
| `@site/content-types` | What this site holds, and how each type is edited and routed |
| `@site/forms` | What visitors can send |
| `@site/settings` | The settings groups, their defaults and setup rules |
| `@site/routes` | File-based routes, listing pages (`staticRouteListing`), per-route SEO settings |

Anything under `src/site/components` or `src/site/sections` is yours to
redraw, rename or delete — including `Icon.tsx`; the admin draws its own icons
from `src/core/admin/icons.tsx` for that reason. A test fails on any other
`@site/…` import inside `src/core`.

## "But I need to change the core"

Work through this first:

1. **Does the capability already exist?** The field system covers a great
   deal — see `docs/ADDING-A-CONTENT-TYPE.md` and
   `.claude/skills/build-site/references/content-types.md`.
2. **Can it be a section or a page?** Most "the core cannot do this" is a
   layout problem, which belongs in the site layer.
3. **Is it business logic?** Business logic never belongs in the core. No
   `if (site === 'x')`, ever.
4. **Is it a genuine engine gap?** Then make it generic, cover it with a test,
   and document it.
5. **Is it a bug?** Fix it properly, with a regression test.

## Decisions the core makes for you

Some questions have one answer for every site, and the answer lives in the
core so that adding a page, a field or a section cannot change it. Site code
calls the helper; it does not re-derive the rule:

| Question | Call |
|---|---|
| How does a public page read content? | `readEntry` / `readSingleton` / `readList` / `readAll` / `readRelation` / `readReferencing` (`@core/content/render`) — they serve drafts in preview, published entries otherwise |
| Should a listing page or a menu link exist yet? | `listingHasContent` / `visibleLinks` (`@core/content/render`), driven by `staticRouteListing` |
| How does a page get its title, description and share card? | `buildMetadata` / `buildEntryMetadata` (`@core/seo/metadata`) |
| How does structured data get into a `<script>`? | `<JsonLd>` (`@core/seo/JsonLd`) with `entryJsonLd`, `breadcrumbJsonLd`, `faqJsonLd` |
| May this HTML/Markdown be rendered? | `renderMarkdown` / `safeHref` (`@core/security/sanitize`) |
| May this value be a navigation target? | `safeInternalPath` (`@core/security/urls`) |
| How does a route redirect a browser? | `localRedirect` (`@core/security/redirect`) — a path-only `Location` |
| Who may see this admin screen? | `await requireAdmin()` at the top of the page itself (`@core/auth/require-admin`) |
| May a browser render this uploaded file inline? | `mediaHeaders` (`@core/media/serving`) |
| What is this business's WhatsApp or phone link? | `whatsappHref` / `telHref` (`@core/util/phone`) |
| How does a value known only at request time become a style? | `scopedStyle` + `<ScopedStyles>` (`@core/security/style`) |
| How is a `<style>` element written? | `<NoncedStyle>` (`@core/security/NoncedStyle`) |
| How is an image drawn? | `Image` (`@core/media/Image`), or `SiteImage` for a media id |
| Should script-driven motion run now? | `useMotionReduced()` in a client component (`@core/a11y/useMotionReduced`); outside React, `motionReduced()` inside a `subscribePreferences()` listener (`@core/a11y/store`), never the `site:a11y` event alone; in CSS, the `motion-ok:` / `motion-off:` variants |
| Is this colour pair readable? | list it in `src/site/theme/contrast.ts`; `npm run site:check` measures it |
| Which font does the share image use? | `theme.fonts.shareImage` (`src/site/theme/tokens.ts`); `npm run site:check` checks the files against the site's languages |
| Where does a floating button go? | a corner of `FloatingControls` (`src/site/components`), never `fixed` on its own |

Re-implementing one of these is how a site becomes insecure through ordinary
customisation. `tests/boundaries.test.ts` fails the build when a route
hand-rolls a redirect, renders a `style={…}` prop, a bare `<style>` or
`next/image` (all of which the CSP would silently refuse). `tests/auth-session.test.ts`
renders every admin page without a session and fails when one does not send
the request to the sign-in screen.

## Never acceptable

- Site-specific branching inside `src/core`.
- Removing or weakening a security control to make something work.
- Committing a secret, a credential or a production connection string.
- Disabling a test rather than fixing what it caught.
- Writing raw JSON into an entry's `data` around the field system.
- An admin endpoint that does not go through `withAdmin()`.
- Re-deriving one of the decisions above instead of calling it.
