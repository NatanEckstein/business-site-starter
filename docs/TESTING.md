# Testing

> **Advanced** · What the test suites cover. All documents: [docs/README.md](README.md).

Tests are organised around what can hurt a live site, not around file
structure. None of them needs a production secret or an outside service.

```bash
npm run verify      # env + typecheck + lint (with jsx-a11y) + unit/integration tests + site:check
npm run test        # vitest: unit and integration, against real SQLite files in a temp directory
npm run test:e2e    # playwright: desktop and phone, against a running build
npm run test:a11y   # the accessibility part of the browser suite alone
npm run qa:fixtures # edge-case content for the browser suite (test databases only)
npm run a11y:review # the manual accessibility review pack, from a running site
```

The browser tests need a browser installed once per computer
(`npx playwright install chromium`; CI does this itself) and, for the admin
journeys, a test database and sign-in as described in
[ACCESSIBILITY-TESTING.md, "Verifying a new site"](ACCESSIBILITY-TESTING.md#verifying-a-new-site-the-steps).

Accessibility testing has its own document:
[ACCESSIBILITY-TESTING.md](ACCESSIBILITY-TESTING.md).

## In CI

`.github/workflows/ci.yml` runs on every pull request and on `main`, with a
read-only token and actions pinned to commits (the last job, which merges
routine Dependabot updates, is the exception: [DEPENDENCIES.md](DEPENDENCIES.md)):

1. `npm ci` — a clean install from the lockfile.
2. Secret scan (`npm run check:secrets`) over every tracked text file.
3. Dependencies: `npm run deps:audit` reports every advisory, development
   tools included, in the job summary and never fails; then
   `npm audit --omit=dev --audit-level=high` fails on a high or critical one
   in what the site runs ([DEPENDENCIES.md](DEPENDENCIES.md)).
4. Types, lint, `site:check`, unit and integration tests.
5. The deployment preflight must **fail** with an empty production
   environment, naming what is missing.
6. `next build`.
7. Browser journeys and accessibility: `npm run bootstrap`,
   `npm run db:seed -- --demo`, `npm run qa:fixtures`, a production build
   served with `APP_ENV=preview`, then Playwright on desktop and phone. The
   mail service in this job is a port nothing listens on (except while
   `forms.spec.ts` runs its own), so every enquiry is sent while e-mail is
   failing. The accessibility report is the job summary and an artifact
   (`accessibility-report`), pass or fail; the manual review pack is built and
   kept too (`accessibility-review-pack`). Run the workflow by hand with
   "Scan every page" to check every address instead of chosen samples.

## Browser tests (`tests/e2e`)

| File | Covers |
|---|---|
| `journeys.spec.ts` | The acceptance journeys: a draft stays off the live site, publishing puts it there, an earlier version is restored and republished; an enquiry sent while the mail service fails is in the inbox with its delivery status, and neither the inbox screen nor its API answers without a session; the contact form sent by keyboard alone; listings, an article and its category, and the menu on a phone and a desktop, without horizontal scrolling |
| `ui-qa.spec.ts` | Editing before setup, completing setup, the launch button and what it changes in `robots.txt` and the sitemap; writing and publishing a page; every admin screen loading without a client error; settings reaching the live site; drafts invisible until published and gone when unpublished; reordering services |
| `forms.spec.ts` | The contact form and a reference form of every field kind, with and without JavaScript; nothing typed in any address; errors linked to their fields; the inbox showing labels and readable values; the notification e-mail delivered after the outbox retries a failure |
| `auth-session.spec.ts` | Signing in and out; Back, Forward, reload and the bfcache after sign-out; a session ending mid-work; returning to the requested screen; no admin screen without a session; CSRF token renewal; drafts gone after sign-out; the upload limit the media screen states, kept before a file is sent |
| `a11y-pages.spec.ts` | Every page template, found from the page files: axe-core (WCAG 2.2 A/AA) on chosen samples as designed and with every toolbar adjustment; keyboard (skip link, focus ring, obscured focus, traps, reachability); 320 px reflow and enlarged text; a template nothing uses, or a broken link, fails |
| `a11y-interactive.spec.ts` | Every disclosure, menu and dialog opened from the keyboard and scanned open; every fixed part of what opened, and every fixed layer of a page, placed on the screen; every form sent empty and scanned with its errors; tab lists |
| `a11y-admin.spec.ts` | The sign-in screen at the public bar; every admin screen scanned once at WCAG A/AA; the editor's errors marked and linked |
| `a11y-checks-selftest.spec.ts` | Each helper finds its planted defect; exceptions apply only where and until they say |
| `accessibility.spec.ts` | The toolbar itself: its panel and high contrast under axe, the keyboard path into it, every switch, persistence, reset, system preferences; forced colours; the mobile menu and form errors with adjustments on |
| `motion.spec.ts` | Script-driven motion, on the reference component at `/qa/motion` (`QA_FIXTURES=on`) with a fake clock: it stops with the toolbar in this tab, in another tab of the site, and with the system setting changed while the page is open; its own pause control; moving by hand with motion stopped |
| `site.spec.ts` | RTL and `lang`, security headers, zero CSP violations, the admin closed to strangers, 404, robots and sitemap |

Each browser test runs in two Playwright projects, desktop Chrome and a Pixel 7
phone (the admin, the self-test and script-driven motion on desktop only). The accessibility specs
find the site's pages by themselves; nothing needs to be added when a page is.

## Unit and integration tests (`tests/*.test.ts`)

They run as two vitest projects (`vitest.config.ts`):

- **engine**, every file not marked *site* below: the engine's guarantees,
  tested against the reference site in `tests/fixtures/reference-site`, a
  frozen copy of the template's example content types, forms, settings and
  routes. A site that renames, removes or changes its own keeps these tests
  as they are, and passing. Where an engine file checks the site's own
  declarations (the registry and the forms are valid, every settings field
  has a default, every type's icon and page template exist), it imports them
  from `src/site` by path.
- **site**: the site itself, with `@site` as `src/site` throughout.

| File | Covers |
|---|---|
| `content-engine.test.ts` | Drafts never reaching the content database, publish/unpublish, validation, slug uniqueness, automatic redirects, optimistic locking, version restore, singletons, ordering, relations to live entries only |
| `fields-and-schema.test.ts` | Field → Zod derivation, defaults, nested lists, sanitisation on write, unknown keys |
| `launch-and-sitemap.test.ts` | Launch readiness (each blocking and recommended item), the server-side launch gate, `robots.txt` and the sitemap before and after launch, empty listings, `visibleLinks`, noindex entries, preview reading draft relations, FAQ/testimonial helpers, JSON-LD type protection |
| `forms-public.test.ts` | The public field contract; every field kind converted on the server; the no-JavaScript path and its sealed result; consent, honeypot, tokens, duplicates, cross-site posts, rate limits, body ceilings, return addresses |
| `forms-notifications.test.ts` | The notification e-mail (labels, readable values, escaping, Reply-To); the outbox with a failing mail service: the enquiry kept, retries on the backoff, one e-mail per enquiry under concurrent drains |
| `forms-settings-seo.test.ts` | Settings defaults and validation, the SEO coach, metadata, organisation JSON-LD |
| `media-and-outbox.test.ts` | Upload validation, public mirroring, alt text, meaningful and decorative images (a decorative one is never reported as missing a description; a place decorative by design hides one), usage before delete, the outbox with no mail service |
| `export-and-config.test.ts` | The enquiries CSV (BOM, Hebrew headers, formula guard) and content JSON (drafts, settings, no secrets); the environment contract, production requirements, malformed optional values reported rather than fatal; DDL/schema agreement |
| `bootstrap.test.ts` | Migrations, checksums and tamper detection, upgrades, the environment stamp, setup and seed running once (a deleted page stays deleted) |
| `content-sync.test.ts` | Content from code, every mode against real databases: check writes nothing and its plan id changes with any change; add, update and replace; what the owner edited, created, deleted or unpublished stays protected (publishing or an unchanged save does not count; maintenance does not erase the evidence); force only with the plan outside development; an edit between check and write refused, never overwritten; draft mode changing nothing visitors see; settings and menus field by field; links resolved in order, dropped when their target was deleted; files uploaded once, refused where they would not reach the site; renames; undo of entries, removals, settings and publication, with protection restored; the lock; the declaration's own mistakes; the command's guards |
| `content-workflow.test.ts` | The Content workflow's own steps, read from `content.yml` and run in bash: the guard lets the optional `only` and `id` stay empty and checks their characters only when they hold a value, the whole value (several lines included); it still asks for the plan id with `force`, the run id with `undo`, `confirm` before any write to production, and `main` for production; the command the Content step builds from the inputs, with `npm` stubbed so nothing is opened or written |
| `maintenance.test.ts` | The scheduled job: every step recorded, one run at a time, failures recorded by kind, retention, `/api/cron` and its secret, the System screen's assessment |
| `security.test.ts` | CSP shape, scoped styles, CSRF, XSS payloads, link safety, password hashing, IP minimisation, upload magic bytes, audit redaction |
| `hardening.test.ts` | Bounded bodies, security-event counting under floods, cookie prefixes and HSTS, the share image drawing only published titles, prototype pollution, retention windows |
| `boundaries.test.ts` | Engine decisions every site inherits — navigation targets, JSON-LD escaping, how uploads are served, redirect loops — and source scans that fail when a page hand-rolls one of them or renders an inline style the CSP would refuse |
| `admin-api.test.ts`, `auth-and-api.test.ts`, `auth-session.test.ts`, `session-and-preview.test.ts`, `google-sign-in.test.ts` | Sessions, CSRF and origin checks, every admin page refusing to render without a session, preview only with a live session, Google sign-in through its routes with a stubbed token endpoint |
| `accessibility-checks.test.ts` | Discovery finds every page file and matches addresses as Next.js does; sampling; edge-case fixtures pass each type's schema; the accessibility config's validation; exceptions; the QA inventory exists only with QA fixtures on and lists hidden pages |
| `accessibility.test.ts`, `rtl-and-rendering.test.ts` (*site*) | The toolbar's preferences and pre-paint script, contrast arithmetic, every palette pair at AA, the statement's honesty; no physical-direction CSS anywhere in the site layer, routes matching content types |
| `share-image-and-render.test.ts`, `admin-setup.test.ts` | Markdown rendering and the generated share image's text: wrapping, visual order in both directions, prices kept whole, Arabic shaping; the setup wizard's rules |
| `share-image-fonts.test.ts` | Font files read as the renderer reads them (TTF and WOFF drawn; WOFF2 and variable fonts refused, and shown to stop the renderer); the check asking only for what is drawn, with complementary files; `/og` itself in Hebrew, English and Arabic, aligned to the direction |
| `site-share-image-fonts.test.ts` (*site*) | The site's `theme.fonts.shareImage` covering every language the owner can choose and the default texts; real images drawn per language with no font downloaded |
| `site-listings.test.ts` (*site*) | Every listing page in the site's `staticRouteListing` answering 404 until its type has something published, rendering once it has, and 404 again once it has not |
| `deps-audit.test.ts` | The dependency report: one finding per advisory, production told apart from development tools, the direct dependency that brings each in, npm's change of major never presented as a fix |
| `dependabot-automerge.test.ts` | Which Dependabot pull requests merge themselves, against Dependabot's own commit messages: only the `development` and `github-actions` groups at minor or patch; production, majors, security updates, third-party actions, extra commits or files, and a lockfile that moves anything the site runs (`postcss` included), all wait for a person. The configuration it relies on: the groups and 7-day cool-down in `dependabot.yml`, the merge job after both CI jobs with rules from the base branch, write access in that job only, every action pinned to a commit |
| `forms-abuse.test.ts`, `forms-outage.test.ts`, `submissions-access.test.ts`, `notifications-misconfigured.test.ts` | The public form under attack: IPv6 /48 rotation, one caller locking out everyone when the address is unknown, `address:port` entries, duplicates folded into spam, bidi and control characters in names and subjects, a truncated GCM tag, prototype pollution, hostile return paths, CSV formulas; the admin database down mid-submission (a Hebrew failure, what was typed kept); every submissions route behind a session and CSRF; anonymising leaves no personal data in any admin table; a mail-service credential never reaches the admin |
| `svg-hostile.test.ts`, `media-route-hostile.test.ts`, `output-hostile-input.test.ts` | Hostile uploads and output: SVG bypass attempts (scripts, namespaces, entities, `animate`/`set`, CSS loaders) and a time budget for the checker; traversal on the media route against canary copies of `.env.local` and the databases; the media policy on every spelling of a media path; rich text that tries to keep `rel="opener"`; scoped styles, JSON-LD and the share image under hostile values |
| `preview-secret.test.ts` | A preview deployment without its own `SESSION_SECRET` does not start, so the published development default never signs or seals anything on the internet |
| `hosted-deployment.test.ts` | Where Vercel says a deployment is preview or production, `APP_ENV` must agree or the build stops, and the development secret is refused; `DISABLE_RATE_LIMIT` and `QA_FIXTURES` work only on a developer's computer or a loopback CI run, so the brute-force limit holds on a public preview; production refuses database, e-mail and storage addresses that would send a token in plain text; the proxy, the app and the deployment check read `APP_ENV` one way; the deployment check run with a production secrets file ignores `.env.local` |
| `supply-chain.test.ts` | The secret scanner finds secrets set as `.env`, YAML or JSON lines and refuses any tracked environment file but `.env.example`; `.gitignore` covers environment files; every lockfile entry comes from the npm registry with a sha512 integrity |
| `font-licences.test.ts` | Every bundled font file has a licence file starting with the copyright the font embeds, that licence is the complete OFL 1.1, and `public/fonts/LICENSE.txt` lists the file under its actual release |

## When your site replaces the example

The template ships an example site, and a site built from it changes or
removes much of it. What that means for each suite:

- **Unit and integration tests: nothing to do.** The engine's tests run
  against `tests/fixtures/reference-site`, not against your site, so
  renaming, removing or reshaping content types, routes, settings or forms
  leaves them passing. The *site* project checks your own declarations and
  pages, and follows them by itself. Never edit the reference site to build
  a site.
- **Accessibility specs (`a11y-*.spec.ts`, `accessibility.spec.ts`):
  nothing to do.** They find your pages, types and forms by themselves.
- **Browser journeys: adapt the ones that walk the example.** Some journeys
  prove an engine behaviour by walking the example site's own pages, types
  and labels. When you change those, point the journey at your site's
  equivalent and keep what it proves — the behaviour in its name. Do not
  delete a journey because its example page went away, and do not loosen
  what it asserts.

| Journey | Walks | When your site changes it |
|---|---|---|
| `journeys.spec.ts` "the example site on a phone and a desktop" | the בלוג menu link, an example post and its category | Walk your own menu: a listing, one of its entries, a page the entry links to |
| `journeys.spec.ts` "a draft stays off the live site…", `ui-qa.spec.ts` "a draft is invisible…", "reordering services…" | the `service` type, filling in its title and summary | Use a type your site has, and fill in all its required fields |
| `ui-qa.spec.ts` "a new owner can … launch…" | the example business name, the settings groups' labels in the setup wizard, the example's addresses in the sitemap | Your settings' labels, and addresses your site publishes |
| `ui-qa.spec.ts` "an admin can … write a page…", `auth-session.spec.ts` | the `page` type | A type your site has with a page of its own |
| `forms.spec.ts`, the enquiry tests in `journeys.spec.ts` and `ui-qa.spec.ts`, `site.spec.ts` "the contact form…" | the contact form's labels and options (`src/site/forms.ts`) | Your form's labels and options |
| `site.spec.ts` "pages render under the CSP…" | a list of the example's addresses | Your own addresses — a 404 page passes this test, so keep the list real |

These journeys do not yet find the site's pages by themselves, as the
accessibility specs do; until they do, this table is the list.

## What the tests do not cover

- A real deployment to Vercel, Turso, R2, Google sign-in or Resend (stubbed or
  replaced by local equivalents in the tests). See docs/DEPLOY.md.
- Manual accessibility checks with a screen reader, and conformance of the
  finished site, which depends on its design and content. What remains for a
  person is listed in ACCESSIBILITY-TESTING.md, and `npm run a11y:review`
  gathers it.
- The Dependabot merge job against GitHub itself. Its rules are unit-tested
  and its wiring is checked in the workflow file, but the job runs only on a
  real Dependabot pull request; the first routine update after a change to it
  is its first real run, and its job summary says what it decided.
