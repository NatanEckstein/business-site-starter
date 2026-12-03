---
name: build-site
description: Build or change the business website in this template — set the business details, shape the content model, design the pages, write the content, handle SEO and accessibility, and verify the result. Use when asked to build, brand, populate, redesign or launch the site, or to add a content type, page or form. Hebrew/RTL first.
---

# Building a site from this template

The engine is finished: admin, drafts and publishing, enquiries, media, SEO,
accessibility, security. Your job is to turn it into **this business's
website** — its words, its content model, its look — in the site layer.

This workflow is for any AI agent and for a person working by hand.
`AGENTS.md` says how to start a session, what only the person can do, and how
to guide them through a manual step; read it first if you have not.

## The rule that governs everything

```
src/core/**   the engine. Do not change it to build a site.
src/site/**   the site. Your work goes here.
src/app/**    public pages in (site) are yours; /admin, /api, /og, /qa,
              sitemap and robots belong to the engine.
```

If a site cannot be built without editing `src/core`, you have either missed
an existing capability or found a genuine engine gap — read
`docs/CORE-BOUNDARIES.md` first. A real engine bug is fixed properly, with a
test. What the engine guarantees, and what stays your responsibility, is in
`docs/CAPABILITIES.md`.

## Step 0 — Start from a running site

`npm ci && npm run setup && npm run dev` if `.env.local` is missing (local
only, no accounts — a cloud session starts without it). On the person's own
computer, show them the example site and the admin sign-in that setup
printed; in a cloud session, show screenshots. If `docs/site/BRIEF.md`
exists, read it first and continue from it. Then interview them (Step 1) and
agree a plan — the pages, the content types, the look — before Step 2.
Commit as you go, as `AGENTS.md` ("Git, branches and deployments")
describes.

The site may already be online with its starting content (the recommended
path sets up the infrastructure first: `docs/guides/1-infrastructure.md`).
That changes nothing here: you build in code, and the content reaches the
live site with the Content workflow (Step 6).

## Step 1 — Understand the business

Before writing anything, ask. What the person cannot answer yet is noted as
an open question and left off the site — never filled in with a guess.

1. What does the business sell, in a customer's words?
2. Who buys it, and what happens after they are convinced — a call, a form, a
   visit, a WhatsApp message? That one action shapes every page.
3. What makes them choose this business? "Professional and reliable" is not
   an answer; a speciality, a guarantee, a turnaround or a person is.
4. What do customers ask before buying? Those questions are the content plan.
5. What can be proven? Real projects, real photos, real names — and
   customer quotes they have permission to use.

Then the practical details, in one message:

- Which kinds of content the business has, and which the owner will keep up
  (services, projects, team, a blog, FAQ) — what nobody will update is left out.
- The business's name (and legal name), phone, WhatsApp, public e-mail, the
  address enquiries go to, street address, opening hours, social links.
- A logo, colours or fonts already in use; sites they like or dislike.
- The site's language (Hebrew by default; English or Arabic possible).
- For the accessibility statement and the privacy policy: who answers
  accessibility enquiries, what accessibility the premises offer, and where
  privacy requests go.
- Whether they own a domain, and in whose name the provider accounts will be
  opened (`docs/DEPLOY.md`, "Accounts, and what they cost").

**Never invent facts**: no made-up testimonials, statistics, prices, clients
or awards. Unknown facts are left out or asked for.

**Keep what you learn in `docs/site/BRIEF.md`**, committed with your work, so
that the next session — yours or another agent's — continues instead of
asking again:

- the answers, each with where it came from (the person, an existing site, a
  document);
- the open questions;
- what the owner still has to provide (photos, a logo file, permission to
  quote a customer or name a client);
- the plan the person approved, with its date.

Write it in the person's language. It is a working document of the site,
never shown on it, and it holds no secrets.

## Step 2 — Business details and defaults

Put the real details (name, contact, address, hours, SEO defaults, menus)
into the `settings` of the content declaration, `src/site/content/index.ts`:
that is what reaches a database that already exists, and what you can load
again later (Step 6). Keep `siteSettingsDefaults` in `src/site/settings.ts`
for what a group shows before anything is saved — neutral values, or the same
details if the site should be right even with an empty database. Secrets never
go in either — they belong in the environment. Then `npm run site:check`.

## Step 3 — The content model

Work in `src/site/content-types/` — see `references/content-types.md` and the
worked example in `docs/ADDING-A-CONTENT-TYPE.md`. The example site ships
`home`, `page`, `service`, `post`, `category` and `contact`; rename, remove and
add to fit the business — removing one has its own steps
(`references/content-types.md`, "Removing a type"). A type the owner will
never fill in is worse than none. Repeated page sections (FAQ, testimonials, steps) are `list` fields —
reuse `faqField()` and `testimonialsField()` from `sections.ts`.

Every `label`, `help`, `placeholder` and error is Hebrew and written for the
owner: help says what to type and what makes a good value. Decide field names
before content exists — a renamed field loses its stored value.

## Step 4 — The visual language

Set colours, fonts, radius, spacing and motion in `src/site/theme/tokens.ts`
and `src/styles/fonts.css`. Choose a palette that belongs to this business,
and design each page for its purpose instead of repeating one section rhythm
everywhere. Every text/background pair you introduce goes into
`src/site/theme/contrast.ts`, so `npm run site:check` measures it. Read
`references/accessibility.md` before the first CSS.

A font you add to `public/fonts/` brings its upstream licence file unmodified
(`OFL-<Family>.txt` for the Open Font License) and an entry in
`public/fonts/LICENSE.txt`. Remove the files and entries of a font you drop —
except a file still listed in `theme.fonts.shareImage`.
`tests/font-licences.test.ts` fails on a font file with no matching
licence.

**The share image's fonts** (`/og`, the card WhatsApp shows for a link) are
also yours, in `theme.fonts.shareImage` — file names in `public/fonts`, no
engine change. The default is Heebo Bold (Hebrew, Latin) then Vazirmatn Bold
(Arabic). To give the card the brand's typeface, put a file of that font
first:

- **TTF, OTF or WOFF, and static** (one weight, Bold reads best). The renderer
  reads neither WOFF2 nor variable fonts, so the `.woff2` files `fonts.css`
  loads cannot be reused. A static TTF/OTF/WOFF that the site already loads
  can be named as is. Many families publish static files next to the
  variable one.
- **Files complement each other**: each character comes from the first file
  that has it. Keep a second file for any language the first lacks.
- **Every language the owner can choose** in Site Settings (`locale.language`
  options in `src/site/settings.ts`; Hebrew, English and Arabic by default)
  must be covered. `npm run site:check` names any missing character and what
  to do. If the site will never be offered in a language, remove that option
  rather than adding a font for it.
- `npm run test` then draws a real image in each of those languages, and
  fails if a file stops the renderer (some Arabic fonts do) or a font would
  be downloaded while drawing.

## Step 5 — The pages

Public pages live in `src/app/(site)/`, sections in `src/site/sections/`.
Write real JSX. The rules that keep the engine's guarantees intact:

- Read content through `@core/content/render` (`readEntry`, `readSingleton`,
  `readList`, `readAll`, `readRelation`, `readReferencing`) — never query the
  databases directly. These serve drafts in preview and published entries to
  everyone else. Call `notFound()` when an entry is missing.
- Every page exports `generateMetadata` using `buildEntryMetadata` (entries)
  or `buildMetadata` (fixed pages) from `@core/seo/metadata`.
- Structured data goes through `<JsonLd>` (`@core/seo/JsonLd`) with the
  request nonce and the builders in `@core/seo/jsonld` — never a raw
  `<script>` or `next/script`.
- Rich text is Markdown rendered with `renderMarkdown` from
  `@core/security/sanitize`.
- Images: `SiteImage` with a media id. Links from content: let the engine's
  helpers decide (`safeHref`, `@core/util/phone` for tel/WhatsApp).
- No `style={…}` and no bare `<style>`: the CSP drops them silently. Use
  classes (arbitrary values are fine), or `scopedStyle` + `<ScopedStyles>`
  (`@core/security/style`) for a value known only at request time.
- Logical CSS only (`ms`/`me`, `ps`/`pe`, `start`/`end`, `text-start`) —
  `references/hebrew-rtl.md`. Sizes in `rem`, heights as minimums, motion
  behind `motion-ok:`/`motion-off:`, floating buttons inside
  `FloatingControls`.
- One `<h1>` per page, headings in order, native elements first.
- A page that is a file rather than content goes into `staticRoutes` in
  `src/site/routes.ts`; a listing that should exist only once its type has a
  published entry also goes into `staticRouteListing`.
- Forms are declared in `src/site/forms.ts` and rendered with `<SiteForm>`
  and `prepareForm()`, as on the contact page.

The accessibility checks find each new page and content type by themselves
(`docs/ACCESSIBILITY-TESTING.md`); a page no link reaches goes into
`extraPaths` in `src/site/accessibility-checks.ts`.

## Step 6 — The content

Read `references/copywriting.md` before writing any site text, including
microcopy and metadata. Then read `docs/CONTENT-FROM-CODE.md`.

The content lives in the database, and you write it **in code**:
`src/site/content/index.ts` declares the entries of each managed type, the
single pages and the settings groups, with `ref()` for links and `mediaFile()`
for images in `src/site/content/media/`. Load it with the content loader —
the same command at every stage of the site's life:

```bash
npm run content                    # check: what would change, what is protected; writes nothing
npm run content -- update          # add and update what nobody changed in the admin
npm run content -- replace         # also remove what you dropped from the declaration
```

Against the preview or production databases, use the **Content** workflow in
GitHub Actions (check → read the summary → `update`/`replace`), never copied
secrets. The person runs it. It reads repository secrets named for the
environment (`PRODUCTION_CONTENT_DB_URL`, …) or a GitHub environment
(`docs/guides/ai-agent.md` explains the one-time setup). Give the person the
exact inputs for each run. Rules:

- Always `check` first, and read the report before writing.
- Never write content to the databases yourself, and never through the
  admin's API from a script: the loader is what keeps the owner's edits safe.
- What the owner changed, created or deleted in the admin is **protected**
  and listed in the report. Overwrite it only when the person you work for
  asked for exactly that: `--force --plan <id>` with the plan id of the check
  they saw, and the narrowest `--only` that covers it. Say what you overwrote.
- Every write prints a run id; `npm run content -- undo <run-id>` puts it back.
- **The media address is final before the first real image** — the first
  run that uploads `mediaFile()` images to production, and the owner's first
  upload in the admin, the logo included. Each image keeps the address it was
  uploaded under, and the site shows images only from the current
  `S3_PUBLIC_BASE_URL`, so a later change stops every earlier image from
  showing. Ask the person whether `S3_PUBLIC_BASE_URL` (in Vercel, and the
  Content workflow's in GitHub) is already on their domain, e.g.
  `https://media.example.co.il`, and not an `r2.dev` address. If not, guide
  them through `docs/guides/2-build.md`, "כתובת קבועה לתמונות", first.
- An image uploaded through the admin is at most 4 MB (Vercel caps a request
  at 4.5 MB). An image in `src/site/content/media/` may be up to 8 MB, but
  prepare it for the web anyway: about 2,000 px wide is enough.
- `npm run db:seed` is the first deployment's one-time load — on a deployed
  site the person does it with the admin's "הכנת מסדי הנתונים" button;
  changes after that go through `npm run content`.

The example site's texts (`src/site/content/demo.ts`, loaded only with
`--demo`) announce that they are examples; the real site's content replaces
them in `index.ts`, and `replace` removes the examples from a database that
has them.

## Step 7 — SEO

Read `references/seo.md`. The engine handles canonical URLs, Open Graph,
share images, the sitemap, robots, redirects and the launch gate. You give
every page with its own address a distinct, honest title and description, and
structured data that matches what is on the page.

## Step 8 — Verify

```bash
npm run content       # the declaration validates and matches the database (check)
npm run verify        # env, types, lint (incl. jsx-a11y), tests, site:check
npm run qa:fixtures   # test database: edge-case entries for every content type with pages
npm run build
npm run test:e2e      # with the site running: journeys, every template under axe-core, keyboard, forms, phone
npm run a11y:review   # the manual review pack: a11y-review/index.html
```

Changed or removed the example site's types, pages or form? The unit tests
need nothing; the browser journeys that walk the example are re-pointed at
your pages, proving the same behaviour (`docs/TESTING.md`, "When your site
replaces the example").

Read `a11y-report/report.md`. Then look at the site yourself at 375 px and on
a desktop, with the accessibility toolbar at 200% text and in high contrast,
and with the keyboard only — the review pack lists what to check on each
page. Open the admin as the owner would: could they change the phone number,
add a service and publish a post without asking you? If a field confuses, the
fix is its `help` text.

## Step 9 — Going live, launch and hand-over

Follow the guides; do not improvise another deployment. The person follows
the Hebrew guides, in the browser; explain each step in their language and
check the result:

- [`docs/guides/1-infrastructure.md`](../../../docs/guides/1-infrastructure.md) —
  their own copy, the accounts and costs, the databases, storage, Google
  sign-in, the hosting project, and the button that prepares the databases.
  Often done before you start building; if the site is already online, do
  not set anything up again.
- [`docs/guides/3-launch.md`](../../../docs/guides/3-launch.md) — the checks
  before launch, e-mail, the domain, the launch itself (from the dashboard),
  the hand-over checklists, and life after hand-over.
- [`docs/DEPLOY.md`](../../../docs/DEPLOY.md) — the same in technical detail,
  with the command line, preview environments, schema changes and other
  hosts. Each step says what only the person can do (accounts, payments,
  sign-ins, secret values); guide them one step at a time as `AGENTS.md`
  describes, and run the commands and checks you can run yourself.

Before you call the site finished:

- Every page has a purpose and real content; no example text remains.
- The production check (`npm run content` / the Content workflow, `check`) shows
  nothing left to add or update. After hand-over, keep changing content the
  same way: what the owner edits from then on is protected automatically.
- The dashboard's launch list has nothing required open.
- Settings → נגישות is filled in honestly: the status stays "טרם נבדק" unless
  a real check against the standard was made, and only checks actually done
  are ticked.
- `npm run verify` and `npm run test:e2e` pass, the last time with
  `A11Y_FULL_SCAN=1`; the manual review was done and its results exported.
  Passing them is not a claim of conformance, and nothing says it is.

## Reference files

| File | Read it when |
|---|---|
| `references/content-types.md` | Adding, changing or removing a content type or field |
| `docs/CONTENT-FROM-CODE.md` | Writing or loading the site's content; anything about protection, force, undo |
| `references/copywriting.md` | Before writing any site text |
| `references/hebrew-rtl.md` | Any layout, typography or form work |
| `references/seo.md` | Titles, descriptions, structured data, redirects, launch |
| `references/accessibility.md` | Before design work, and before saying you are finished |
| `docs/CORE-BOUNDARIES.md` | Whenever you are tempted to edit `src/core` |
| `docs/guides/` (Hebrew), `docs/DEPLOY.md` | Putting the site online, launching it, handing it over |
