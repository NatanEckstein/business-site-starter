# Architecture

> **Advanced** · For developers changing or reviewing the engine; not needed to build a site. All documents: [docs/README.md](README.md).

A template for one business website. One clone, one deployment, one pair of
databases. Hebrew and right-to-left are the default throughout.

## The shape of it

```
src/
├── core/          the engine — the same for every site, not edited to build one
│   ├── env/       environment contract, validation, deployment diagnosis
│   ├── db/        two databases, three connections, baseline DDL, upgrades
│   ├── security/  crypto, CSP, CSRF, sanitisation, URLs, redirects, rate limiting
│   ├── auth/      sessions, Google sign-in, password sign-in (not in production), the admin gate
│   ├── content/   field system, type registry, entries, publishing, settings, setup, launch readiness
│   ├── media/     storage (S3-compatible or local), upload checks, safe serving
│   ├── forms/     form contract, submissions (JSON and plain form posts), anti-spam, presentation
│   ├── integrations/ the e-mail notification outbox
│   ├── jobs/      scheduled maintenance: the run, its lock and its record
│   ├── export/    enquiries as CSV, content as JSON
│   ├── seo/       metadata, JSON-LD, the SEO coach, share images
│   ├── api/       admin API plumbing: context, scopes, handler, responses
│   ├── a11y/      the accessibility toolbar, high contrast, contrast arithmetic
│   ├── admin/     admin UI, generated from field definitions
│   └── util/      request context, audit log, health report, phone links
│
├── site/          this site — everything specific to this business
│   ├── content-types/     what the site holds (plus sections.ts: FAQ and testimonial list fields)
│   ├── forms.ts           what visitors can send
│   ├── settings.ts        business settings, their defaults and admin form
│   ├── routes.ts          file-based routes and their sitemap rules
│   ├── theme/             design tokens and the contrast pairs to measure
│   ├── components/        presentation primitives
│   └── sections/          page sections
│
├── app/           routes: public pages in (site) belong to the site layer;
│                  /admin, /api, /og, /qa, sitemap and robots belong to the engine
├── styles/        global CSS and the bundled webfonts
└── proxy.ts       CSP nonce, security headers, redirects
```

The dependency direction is one-way. `site` imports from `core` for
behaviour. `core` reads exactly four declarations from the site layer — the
registration points:

| Module | What the engine takes from it |
|---|---|
| `@site/content-types` | the content types: fields, routes, SEO hints, admin options |
| `@site/forms` | the public forms |
| `@site/settings` | the settings groups, their defaults and setup rules |
| `@site/routes` | file-based routes (`staticRoutes`), listing pages that exist only while their type has a published entry (`staticRouteListing`), and per-route SEO settings |

A test fails on any other `@site/…` import inside `src/core`.

## Two databases

| | Content (`CONTENT_DB_*`) | Admin (`ADMIN_DB_*`) |
|---|---|---|
| Holds | published entries and their relations, settings, public media metadata, redirects | working copies, versions, enquiries, notification outbox, sessions, audit log, security events, rate limits, all media, maintenance runs |
| Read by | the website, through a read-only connection | the admin |
| Written by | the publish action, settings saves and media | the admin |

A draft is not hidden by a query filter — it is not in the content database at
all, so a forgotten `where` clause cannot leak one. In production the website
reads with a read-only token, and the connection itself refuses write
statements (`src/core/db/client.ts`).

Each database is stamped by `npm run bootstrap` with its role (`public` for
the content database, `admin`), its environment and a pair id. Every later bootstrap reads the stamps
before changing anything and stops if the databases belong to another
environment, are swapped, or were updated by newer code
(`scripts/db/preflight.ts`). The application never reads the stamp.

## The content engine

Content types are declarations, not tables. Every entry of every type is one
row with a JSON `data` column, validated against the type's fields
(`src/core/content/fields.ts`, `schema.ts`). Consequences:

- adding a content type or a field never changes the SQL schema;
- the admin editor, the API, validation, metadata and the export all derive
  from the same declaration, so they cannot drift apart;
- one set of authorisation checks covers every type.

Repeated page sections — the FAQ and testimonials on the example pages — are
`list` fields declared once in `src/site/content-types/sections.ts` and added
to the types that show them. `faqItems()` and `testimonialItems()` read them
back; a testimonial is shown only once the owner marks it approved.

The schema itself is a frozen baseline (`src/core/db/ddl.ts`, migration
`0001_initial`) plus additive, checksummed upgrades
(`src/core/db/upgrades.ts`, pinned in `scripts/db/migrations.ts`).
`npm run bootstrap` applies and records them; the admin database applies a
pending upgrade itself if a deployment ran ahead of it, and records it the
same way. See `docs/DEPLOY.md`, "Schema changes".

## Drafts, publishing and versions

```
edit → save (admin DB; the previous state becomes a version) → publish (copy to content DB) → revalidate
```

- Every save keeps the previous state as a version; restoring one writes it
  back as a new draft, so a restore never publishes by itself.
- A save carries the version it was based on; a save from a stale tab is
  refused instead of overwriting.
- Publishing validates. Changing the slug of a published entry adds a
  permanent redirect from the old address.
- Unpublishing removes the public copy and keeps the draft.

Public pages render per request, so a publish is visible at once.

## Reading on the public side, and preview

Public pages read through `@core/content/render`: `readEntry`, `readSingleton`,
`readList`, `readAll`, `readRelation` (the entries a relation field points at)
and `readReferencing` (e.g. the posts in a category). Normally these read the
content database. An admin who opens a preview gets Next's draft mode, and the
same functions then read the working copies — relations included — so the
preview is the real page. Draft mode alone is not enough: drafts are shown only
while the same browser also holds a live admin session.

`listingHasContent()` and `visibleLinks()` implement `staticRouteListing`: a
listing such as `/services` answers 404, is left out of the sitemap and is
dropped from menus until its type has something published.

## Settings, setup and launch

Settings are business values the owner maintains (name, contact details,
menus, SEO defaults, brand colour, accessibility statement details,
retention). Defaults live in `src/site/settings.ts`; the database stores only
what was changed, and a save applies at once — there is no draft for a phone
number.

The setup wizard (`/admin/setup`) walks the groups that declare a
`setupOrder`. It is offered from the dashboard's attention list, never forced:
the owner can edit content from the first minute.

A new site starts hidden from search engines (`seo.noindexSite`). The launch
readiness list (`src/core/content/readiness.ts`, shown on the dashboard by
`LaunchPanel`) checks the business details, a published home page, that every
published entry still validates, that the form reaches the inbox and that the
deployment has no open errors; e-mail, the contact page and a privacy policy
are recommendations. The server refuses to switch `noindexSite` off — from the
launch button or from Settings — while a blocking item is open. Hiding the site
again never needs the check.

## Enquiries

```
browser → POST /api/forms/<key> (same-origin, rate limit, body limit)
        → validate against the form → spam score → store in the admin DB
        → queue an e-mail in the outbox → send right after the response (after())
```

The enquiry is stored before any e-mail is attempted. A failed send is retried
with a back-off and then by scheduled maintenance; `notificationStatus()` tells
the inbox where each e-mail stands, and the e-mail carries the visitor's
address as Reply-To. The same form works without JavaScript: the browser posts
it, and the server answers with a redirect back to the page and the outcome
sealed in a short-lived cookie.

## Scheduled maintenance

One job, `runMaintenance` in `src/core/jobs/maintenance.ts`: retry pending
e-mail, then apply every retention window (deleted and spam enquiries, expired
sessions and sign-in states, old audit and security records, rate-limit
counters, notification receipts, run records). It is started by `/api/cron`
with `CRON_SECRET` — scheduled daily by `vercel.json` on the documented
deployment — or by the owner on the System screen. A run's row in
`maintenance_runs` is also its lock; the System screen and the attention list
report what actually ran.

## Requests

```
browser → proxy.ts (nonce, security headers, redirects)
        → route
        → core service (validates, authorises, audits)
        → database
```

Every admin API route goes through `withAdmin()` — session, scope, CSRF and
origin checks, rate limiting, error translation — so a route cannot forget a
check by omission. All signed-in admins hold every scope today; the per-route
scope declarations are the place to hook in roles later.

## Decisions the core owns on the site's behalf

| Question | Answer |
|---|---|
| May this value be a navigation target? | `@core/security/urls` |
| May this HTML/Markdown be rendered? | `@core/security/sanitize` (`renderMarkdown`) |
| How is structured data written into a script? | `@core/seo/JsonLd` |
| May a browser render this uploaded file inline? | `@core/media/serving` |
| What is this business's WhatsApp or phone link? | `@core/util/phone` |
| What has the visitor asked of the display, and is motion stopped? | `@core/a11y/preferences`; `useMotionReduced()` (`@core/a11y/useMotionReduced`) in a component, `motionReduced()` with `subscribePreferences()` (`@core/a11y/store`) elsewhere |
| How does a request-time style value reach the page? | `@core/security/style` (`scopedStyle`, `<ScopedStyles>`) |
| How is an image drawn under the CSP? | `@core/media/Image` (or `SiteImage` for a media id) |

`tests/boundaries.test.ts` covers them and fails when a route hand-rolls one
instead.

## Generated assets

- **`/og`** renders a 1200×630 share image from the page's published title,
  in the brand colour, laid out in the site's writing direction. Its fonts are
  the site's: `theme.fonts.shareImage`, read and checked by
  `src/core/seo/share-image-fonts.ts` (TTF, OTF or WOFF, static; each
  character from the first file that has it). `src/core/seo/og-text.ts`
  shapes Arabic into presentation forms and reorders Hebrew and Arabic into
  visual order, because the renderer does neither correctly. The URL names
  the page (`?path=`), never the text, so it cannot print arbitrary words
  under the business's name.
- **`sitemap.xml` and `robots.txt`** are built per request from the registry,
  the published entries, `src/site/routes.ts` and Settings, so publishing and
  launching need no redeploy.

## Setup and environment

- `npm run setup` (local only): `.env.local`, both databases, starter content
  and the example site. The seed records each layer in the admin database and
  never runs it twice, so a rerun keeps edits and deletions
  (`scripts/setup.ts`, `scripts/db-seed.ts`).
- **Content from code** (`src/core/content/sync`, `docs/CONTENT-FROM-CODE.md`):
  the site's content is declared in `src/site/content/` and loaded through the
  entry and settings services by `npm run content` or the Content workflow —
  check, add, update, replace, undo — for the life of the site. Whether the
  code or the owner owns each entry is read from `created_by` and the version
  history; what the owner changed, created or deleted is not overwritten
  without `--force` and the plan id of a check. The seed is its first, one-time
  run in `add` mode. The core receives the declaration as an argument; it does
  not import it.
- `src/core/env` validates the environment once. A bad value in an optional
  variable is reported and ignored rather than taking the site down;
  `diagnoseEnvironment()` lists every problem without throwing, and
  `npm run env:check:deploy` — the first step of `npm run build` — fails a
  deployment with the list and how to fix each item.

## Extension points

| Add | Where |
|---|---|
| A content type | `src/site/content-types/` — see `docs/ADDING-A-CONTENT-TYPE.md` |
| A repeated section (FAQ-like) | a `list` field, as in `src/site/content-types/sections.ts` |
| A form | `src/site/forms.ts`, rendered with `<SiteForm>` and `prepareForm()` |
| A settings group | `src/site/settings.ts` |
| The site's content (pages, settings, menus) | `src/site/content/` — loaded with `npm run content` |
| A page | `src/app/(site)/` + `src/site/routes.ts` |
| A section | `src/site/sections/` |
| An icon on the website | `src/site/components/Icon.tsx` |
| An icon in the admin | `src/core/admin/icons.tsx` (engine change) |
| A field kind | `src/core/content/fields.ts` + `schema.ts` + `FieldInput.tsx` (engine change) |
| A schema change | an upgrade in `src/core/db/upgrades.ts`, pinned (engine change) |

## Where an excluded feature would plug in

The template leaves several features out on purpose. If a site needs one:

- **Analytics or a tag manager.** Add the script in the site layout
  (`src/app/(site)/layout.tsx`) with the request nonce, and list its origins
  in `CSP_SCRIPT_SRC_EXTRA` / `CSP_CONNECT_SRC_EXTRA`; the strict CSP blocks it
  otherwise. Cookies that are not strictly necessary need the visitor's
  consent first, and the privacy page must say what is collected.
- **Webhooks or a CRM integration.** Next to the e-mail outbox in
  `src/core/integrations/`: queue after the enquiry is stored, never before,
  and deliver from the outbox with retries, as `notifications.ts` does.
  Outbound requests to addresses someone else chose need an SSRF guard.
- **An AI connection (MCP) to the live site.** Not provided. It would be a
  remote endpoint with its own authorization server, so adding it is an
  engine change with its own security review. (Working on the site's code
  with an AI coding agent needs nothing of the kind: see `AGENTS.md`.)
- **A static HTML export or a content importer.** Not provided. The content
  JSON export is a readable backup, not an import format.

## Further reading

- `docs/CAPABILITIES.md` — what the engine guarantees and what depends on the site
- `docs/CORE-BOUNDARIES.md` — what not to touch, and why
- `docs/SECURITY.md` — the threat model and the controls
- `docs/DEPLOY.md` — deployment, schema changes, maintenance
- `docs/ADMIN.md` — the admin, screen by screen, and the data export
- `docs/ACCESSIBILITY.md` — the toolbar, the statement and the checks
- `docs/TESTING.md` — what is covered and how to run it
- `.claude/skills/build-site/SKILL.md` — the workflow for building a site
