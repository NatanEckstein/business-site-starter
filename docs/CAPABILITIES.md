# What the template provides — and what depends on your site

> **Reference** · What you can rely on, and what is yours to get right. New here? Start with the [guides](README.md).

The engine (`src/core`) is responsible for the things that repeat from site to
site. You design pages, write content and shape the content model in the site
layer (`src/site`, the public pages in `src/app/(site)`). This page says, for
each capability, what keeps working whatever you change there, what you can
break from the site layer, and which check catches it.

**Engine guarantees** hold however the site layer is designed, because the
site layer cannot reach around them. **Site responsibilities** are things the
engine supports but cannot do for you; a check flags most of them.

## Content and publishing

| | |
|---|---|
| Engine guarantees | Drafts never reach the content database until published; a published page changes only when its draft is published again. Every save keeps a version; restore brings any version back as a draft. A change in a second tab is refused, not overwritten (optimistic version check). Published content is re-validated by the launch list. Renaming a published page's address adds a permanent redirect. |
| Site responsibilities | Render every field you declare (a field nobody renders is one the owner fills in for nothing). Read content through `@core/content/render` (`readEntry`, `readList`, `readAll`, `readRelation`, `readReferencing`) so preview shows drafts. |
| Checked by | `tests/content-engine.test.ts`, `tests/launch-and-sitemap.test.ts`, the browser journey in `tests/e2e/journeys.spec.ts`; `npm run site:check` for the definitions. |

## Content from code

| | |
|---|---|
| Engine guarantees | Content declared in `src/site/content/` loads through the same services as an admin edit (validation, versions, redirects, audit), as often as needed. An entry or settings group the owner changed, an entry they created or deleted, and one they took off the site are not overwritten, removed, recreated or republished without `--force` — which outside development needs the plan id of a check, and is refused if anything changed since. A save between check and write is reported, never overwritten. Production writes need confirmation; the databases' environment stamps are checked first; one run at a time. Every run can be undone. |
| Site responsibilities | Keep the declaration the site's truth while building; leave out the types the owner writes (a type in the declaration is managed by code). Run `check` and read it before writing; use `force` only for what the owner agreed to. |
| Checked by | `tests/content-sync.test.ts`; `npm run content` (check) validates the declaration against the content types. |

## Enquiries

| | |
|---|---|
| Engine guarantees | An enquiry is validated, scored for spam and **stored before** any e-mail is attempted. E-mail failures are retried by the outbox (immediately, then 1 min … 6 h, then by scheduled maintenance) and the enquiry page shows the delivery state. The form works without JavaScript. Honeypot, signed render token, link count and per-network rate limits; nothing typed ends up in a URL. Only signed-in admins can read the inbox (screen and API). CSV export opens in Excel with Hebrew intact and refuses spreadsheet formulas. |
| Site responsibilities | Declare forms in `src/site/forms.ts`; render them with `<SiteForm>` and `prepareForm()` (as `src/app/(site)/contact/page.tsx` does). Keep forms short. |
| Checked by | `tests/forms-public.test.ts`, `tests/forms-notifications.test.ts`, `tests/e2e/forms.spec.ts` (with and without JavaScript, a mail service that fails first), `tests/e2e/journeys.spec.ts` (desktop and phone). |

## SEO

| | |
|---|---|
| Engine guarantees | Every page that calls `buildMetadata`/`buildEntryMetadata` gets title, description, canonical, robots, Open Graph and a generated share image (`/og`) in Hebrew, English or Arabic, drawn from bundled fonts the site chooses (`theme.fonts.shareImage`). `sitemap.xml` and `robots.txt` are built per request from what is published, so publishing needs no redeploy. A new site starts hidden from search engines and is launched from the dashboard once it is ready. Redirects are applied before routing, without loops or chains. JSON-LD is serialised safely. |
| Site responsibilities | Call the metadata builders in each page's `generateMetadata`; emit JSON-LD with `<JsonLd>` (never a raw `<script>`); list file-based pages in `src/site/routes.ts`; write real titles and descriptions. |
| Checked by | `tests/forms-settings-seo.test.ts`, `tests/launch-and-sitemap.test.ts`, `tests/rtl-and-rendering.test.ts` (every routable type has a page file and an index route), the SEO panel in the editor for the owner. |

## Accessibility

| | |
|---|---|
| Engine guarantees | The visitor toolbar (text size, high contrast, highlighted links, stopped motion, spacing, readable font) and an honest accessibility statement at `/accessibility` that never claims a check nobody made. Every brand colour the owner picks is darkened as needed to keep buttons readable (4.5:1). The admin is keyboard-operable and labelled. |
| Site responsibilities | Semantic headings, labels and alt text in your pages, and `decorative` on a `SiteImage` wherever your design uses a picture as decoration (a thumbnail beside its own title); colours only through the tokens in `src/site/theme/tokens.ts`; sizes in `rem`; motion behind `motion-ok:`/`motion-off:`; floating buttons through `FloatingControls`. **Conformance of the finished site is not something the template can promise**: it depends on your design and content, and needs a real check. |
| Checked by | `npm run site:check` measures every declared text/background pair; `tests/accessibility.test.ts`; the browser suite (`tests/e2e/a11y-*.spec.ts`, `accessibility.spec.ts`) finds every page template from the page files and runs axe-core (WCAG 2.2 A/AA), keyboard and reflow checks on chosen samples with edge-case content, exercises menus, dialogs and forms, and scans the admin. **It covers what it can measure on the pages and states it visits**; the rest is the manual review (`npm run a11y:review`, docs/ACCESSIBILITY-TESTING.md). |

## Hebrew and right-to-left

| | |
|---|---|
| Engine guarantees | `lang`/`dir` from Settings; the admin, every message and every error in Hebrew; `Ltr`/`Num` helpers for numbers and Latin text; share images laid out in the site's direction, with Arabic shaped and Hebrew/Arabic in visual order. |
| Site responsibilities | Logical CSS only (`ms`/`me`, `ps`/`pe`, `start`/`end`); Hebrew copy written for the business owner. |
| Checked by | `tests/rtl-and-rendering.test.ts` fails on `ml-`, `pl-`, `text-left` and similar anywhere in the site layer. |

## Security

| | |
|---|---|
| Engine guarantees | A nonce-based Content-Security-Policy with no inline styles or scripts, and security headers on every response (including the proxy's own redirects). Admin sessions stored server-side, with idle and absolute expiry; CSRF and origin checks on every admin write; Google sign-in in production, password sign-in only outside it. Rich text sanitised on write and on render. Uploads checked by their bytes, SVGs through a strict allow-list. The public website reads published content through a read-only connection; drafts, enquiries and sessions live in a separate database. Rate limits on sign-in, forms, uploads and the admin API. Secrets only in the environment; a scanner in CI. |
| Site responsibilities | Do not add inline `<script>`/`style=`; use `ScopedStyles`/`NoncedStyle` for dynamic CSS. Add a third-party script only with its origin in `CSP_SCRIPT_SRC_EXTRA`. Keep business logic and secrets out of `src/core`. |
| Checked by | `tests/security.test.ts`, `tests/hardening.test.ts`, `tests/security-regressions.test.ts`, `tests/boundaries.test.ts` (source scans that keep the site layer from bypassing the sanitiser, the JSON-LD serialiser or the read-only connection), `tests/e2e/site.spec.ts` (headers and zero CSP violations), `npm run check:secrets`. |

## Operations

| | |
|---|---|
| Engine guarantees | `npm run setup` from a clean copy, repeatable without losing edits or deletions. `npm run bootstrap` with an environment stamp that refuses the wrong databases. A deployment preflight that lists every missing setting with how to fix it. One scheduled job (`/api/cron`, scheduled by `vercel.json`) that retries e-mail and applies the retention windows, with a record of every run on the System screen. A launch-readiness list on the dashboard. Exports of enquiries (CSV) and content (JSON). |
| Site responsibilities | Keep `.env.example` and docs in step if you add a setting; keep a schema change additive and pinned (docs/DEPLOY.md). |
| Checked by | `tests/bootstrap.test.ts`, `tests/maintenance.test.ts`, `tests/export-and-config.test.ts`, the CI preflight step. |

## Not included

Analytics and campaign reports, third-party tracking with a consent banner,
webhooks and outbound integrations, API keys, an AI/MCP connection, a static
HTML export, and an importer for the content JSON. See the README for why,
and `docs/ARCHITECTURE.md` for where each would plug in.
