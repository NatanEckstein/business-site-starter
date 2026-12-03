# Accessibility testing

> **Reference** · Checking a site's accessibility. New here? Start with the [guides](README.md).

How a site built from this template is checked for accessibility: what runs
by itself, what it proves and what it cannot, and what a person still has to
do. The engineering target is **WCAG 2.2 AA**, the basis of the Israeli
standard IS 5568.

**No automated result is a conformance claim.** Tools find a part of the
problems — the measurable part. Passing every check here means no measurable
defect was found on the pages and states that were checked, not that the site
conforms. Conformance is established by a person checking the site against the
standard (the manual tier below), and stated by the owner in Settings →
נגישות. The report, the review pack and this document all say so, and nothing
in the template may say otherwise.

The toolbar, the statement and how high contrast works are in
[ACCESSIBILITY.md](ACCESSIBILITY.md). This document is about checking.

## Verifying a new site: the steps

For the developer of a site built from the template, in order.

**1. Every change: `npm run verify`.** Lint with jsx-a11y's recommended rules
as errors; the palette's text/background pairs measured (`site:check`, from
`src/site/theme/contrast.ts` — add every pair your design puts together);
`src/site/accessibility-checks.ts` validated; the unit suites, including the
markup guards in `tests/accessibility.test.ts`.

**2. A test database with edge-case content.** In `.env.local`:

```bash
QA_FIXTURES=on
ADMIN_EMAILS=you@example.com
ADMIN_PASSWORD_HASH=...        # from: npm run hash:password
DISABLE_RATE_LIMIT=true        # the admin checks sign in more than once
```

then:

```bash
npm run qa:fixtures            # two entries per content type with pages: everything filled / only what is required
```

**3. The browser suite.** Once per computer, install the browser the tests
drive:

```bash
npx playwright install chromium
```

Then, with the site built and running (or let Playwright build and start it
on port 3000):

```bash
E2E_ADMIN_EMAIL=you@example.com E2E_ADMIN_PASSWORD=... npm run test:a11y
```

Read `a11y-report/report.md`. A blocking finding names the rule, the WCAG
criterion, every page and state it was seen on, the elements, and a link to
how to fix it. Without the admin variables only the sign-in screen of the
admin is checked; without `QA_FIXTURES=on` discovery falls back to links and
the sitemap, and declared forms that no page shows are not opened.

**4. The manual review.** `npm run a11y:review` writes
`a11y-review/index.html`: open it in a browser and work through it (below).
Export the results when done and keep them with the project.

**5. Before hand-over: everything, once.** `A11Y_FULL_SCAN=1 npm run test:a11y`
scans every address of every template instead of a few chosen ones (in CI:
run the workflow by hand with "Scan every page"). Then fill in Settings →
נגישות from what was actually checked — the status stays "טרם נבדק" unless a
check against the standard was done.

`npm run qa:fixtures -- --remove` deletes the test entries again. The command
refuses to run unless `QA_FIXTURES=on`, which the engine ignores in
production: test content never reaches a live database.

## What runs where

| Tier | Command | When | What |
|---|---|---|---|
| Static | `npm run verify` | every change, CI | jsx-a11y lint; palette contrast; the accessibility config; unit guards (no positive `tabIndex`, no zoom lock, outline focus ring, logical CSS, motion variants, toolbar model, statement honesty); discovery, sampling and fixture logic (`tests/accessibility-checks.test.ts`) |
| Browser | `npm run test:a11y` (part of `npm run test:e2e`) | before hand-over, CI | every page template, its menus, dialogs and forms, the toolbar, the admin — desktop and phone (admin: desktop) |
| Report | written by every Playwright run | CI job summary and artifact | `a11y-report/report.md` and `report.json` |
| Review pack | `npm run a11y:review` | before hand-over; CI artifact | `a11y-review/index.html`: what a person needs to judge, and the checklist |
| Manual | a person, with the pack and assistive technology | before hand-over, after redesigns | the checks only a person can make |

## How pages are found

There is no list of pages to maintain.

1. **Templates.** Every `page.tsx` under `src/app/(site)` is a template
   (`/blog/[slug]`), read from the file system — route groups, private folders
   and parallel slots handled as Next.js does — plus the not-found page.
2. **Addresses** come from four places: the engine's inventory
   (`/qa/inventory`: every published entry, noindex ones included, every
   content type and form — test environments only, a 404 elsewhere); the
   sitemap; a crawl of the site's own links from the home page and every fixed
   route (`A11Y_CRAWL_LIMIT`, default 250 pages); and `extraPaths` in
   `src/site/accessibility-checks.ts` for what no link reaches. Each address
   is matched to its template with Next.js's precedence (a fixed segment
   before a dynamic one before a catch-all).
3. **Samples.** A fixed template has one address. A dynamic one may have
   hundreds that render through the same code, so a few are chosen from what
   their server-rendered `<main>` contains (element kinds, roles, input types,
   decorative and described images, Latin text, very long words): **the page
   with the most kinds of content; the sparsest page** (how the template looks
   with optional parts empty); **then any page that adds a kind not yet seen**
   (a table, a video, a form); then the longest text. `samplesPerTemplate`
   (default 3) sets how many; `A11Y_FULL_SCAN=1` takes them all. The report
   says which addresses were chosen and why.

A template nothing uses fails the coverage test ("every page template has
something to scan"), as does a link on the site that answers with an error —
a template cannot pass by not being looked at.

### Edge-case content

`npm run qa:fixtures` (`scripts/qa-fixtures.ts`) generates two entries for
every collection type with its own pages, from the type's field definitions —
so a type a site adds gets them with no code:

- **rich** — every field filled; lists at three items; relations to real
  entries; an uploaded test image with alt text; rich text using every
  construct the renderer allows: headings to h4, nested lists, a table, a
  quote, code, a rule, internal and external links, English and numbers inside
  Hebrew, and a long URL that does not wrap;
- **minimal** — only the required fields, at their shortest.

The sampling picks them up as "most kinds of content" and "sparsest" on their
own. Both are noindex, titled as test content, and contain no facts about any
business.

## What the automated checks do

### Every page template (`tests/e2e/a11y-pages.spec.ts`), desktop and phone

| Check | How | WCAG |
|---|---|---|
| axe-core as designed | WCAG 2.0, 2.1, 2.2 A/AA rules plus enforced best practices (heading order, one `h1`, landmarks, skip link…) on every sample | many; see the matrix |
| axe-core with every adjustment on | text 150%, high contrast, highlighted links, motion stopped, text spacing, readable font — first sample | 1.4.3, 1.4.12 and the rest under stress |
| Keyboard | Tab through up to 80 stops: the first stop is a skip link whose target exists; every stop has a focus ring; none is covered by the sticky header or the floating dock; focus never sticks; once the walk completes, every visible control was reached | 2.4.1, 2.4.7, 2.4.11, 2.1.2, 2.1.1 |
| Reflow | no sideways scrolling at 320px; nor with text 150% and spacing on | 1.4.10, 1.4.4, 1.4.12 |

### Interactive parts (`tests/e2e/a11y-interactive.spec.ts`)

Found by role and attribute — not by this site's names — on one page of each
template, each exercised once wherever it first appears:

- **Disclosures, menus, dialogs** (`aria-expanded`, `aria-haspopup`,
  `<summary>`): opened from the keyboard; `aria-expanded` must follow;
  what it controls must appear; the page is scanned open; a dialog must take
  focus, close on Escape and give focus back; a disclosure must close again.
  What opened must be placed on the screen: a transform, filter or
  backdrop-filter on an ancestor (a blurred sticky header, say) would hold its
  `position: fixed` parts inside that ancestor instead, and a full-screen menu
  would open squeezed into the header's strip.
  The mobile menu on the phone project, the toolbar panel, FAQ answers — and
  any component a site adds that follows the ARIA patterns. One that does not
  expose its state is not found, which is itself the defect.
- **Fixed layers**: every `position: fixed` element on each page as it is —
  the floating dock, and anything a site adds — must be placed on the screen
  in the same way. The browser itself says whether an ancestor holds one
  (`offsetParent`); axe does not check this.
- **Forms**: every form on the sampled pages, and every form declared in
  `src/site/forms.ts` on its test page (`/qa/forms/<key>`), sent empty.
  Nothing may be sent; each missing field must be marked `aria-invalid` with
  its error linked (`aria-describedby`); the errors must be focused or
  announced; the page is scanned with the errors showing. The reference form
  of every field kind is covered in depth by `forms.spec.ts`, with and without
  JavaScript.
- **Tab lists**: each tab controls a panel; the arrow keys move between tabs
  (in a right-to-left page, ArrowLeft is next).

### The toolbar and the shared keyboard path (`tests/e2e/accessibility.spec.ts`)

The panel and high-contrast palette pass axe; the shortcut is the second
stop, the panel traps focus and returns it; forced colours keep the focus
ring; every switch, text steps to both ends, persistence before first paint,
reset style for style, the system's motion and contrast preferences, other
tabs, blocked storage, no CSP violations; the mobile menu and form errors with
adjustments on.

### The admin (`tests/e2e/a11y-admin.spec.ts`), in proportion

The admin is used by the owner and whoever they hand it to, mostly on a
computer — so it gets a basic, cheap check, not the public site's treatment:
one axe scan of every admin screen (found from the admin's own navigation and
matched to the screen files under `src/app/admin`, so a new screen is covered
by itself), and the entry editor with its errors showing (fields marked and
their errors linked). Desktop only; no toolbar states, no reflow sweep. Every
WCAG A/AA violation fails; best-practice findings are advice. The sign-in
screen, which anyone can reach, is held to the public site's bar, with a
refused sign-in too.

### The checks can fail (`tests/e2e/a11y-checks-selftest.spec.ts`)

A page built with one known defect per check — an image without alt, a
control without a focus ring, a keyboard trap, a disclosure whose
`aria-expanded` does not follow, a full-screen menu held inside a blurred bar,
a floating layer held inside a transformed wrapper, a form error neither
linked nor announced —
and each helper must name its defect; an accepted exception must apply only
inside its selector and stop applying after its date. A helper that stops
seeing fails here, not silently on a real site.

## What fails the build

**On the public site:** every axe violation of a WCAG 2.0–2.2 A or AA rule,
whatever axe's impact label, plus the enforced best practices; and every
failed behaviour check (keyboard, focus, reflow, forms, dialogs, coverage).
Impact is not used as a filter: a "minor" WCAG failure is still a failure of
the target, and the enforced best practices are the ones that break a screen
reader's outline of the page.

**In the admin:** every WCAG A/AA violation. Best practices are advice.

**Never failing, always reported:** what axe could not decide ("incomplete":
text over an image, a colour behind a translucent layer) — the tool's limit,
not a site defect, listed for a person to check — and best-practice advice.

### Accepted exceptions

When a violation cannot be fixed now, it is recorded — not hidden — in
`exceptions` in `src/site/accessibility-checks.ts`:

```ts
exceptions: [{
  rule: 'color-contrast',
  paths: ['/blog/[slug]'],                 // addresses or templates; omit for everywhere
  selector: '.cover-caption',              // only inside this; omit for any element
  reason: 'כיתוב מעל תמונת השער; העיצוב החדש מוסיף רקע. המידע מופיע גם בגוף הכתבה.',
  reviewBy: '2027-03-01',
}],
```

The matching elements stop failing the build and are listed under "accepted
exceptions" in every report, with the reason. `npm run site:check` refuses an
exception without a real reason, for a rule axe does not have, or set more
than a year ahead; on its review date it stops applying and the check fails
again. Whatever is excepted is a known limitation, and belongs in the
statement's "known limitations" too.

`KNOWN_LIMITATIONS` in `tests/e2e/helpers/axe.ts` is different: rules switched
off everywhere because of the tool, not the site. It is empty.

## The report

Every Playwright run writes `a11y-report/report.md` and `report.json`
(`tests/e2e/reporters/accessibility-report.ts`). In CI the Markdown is the
job's summary on GitHub and both are kept as the `accessibility-report`
artifact, pass or fail; the HTML Playwright report (with each scan attached)
is kept on failure.

It holds, in order: the result and the counts for the site and the admin;
each blocking rule **once**, with every page, device and state it was found
in, the elements and how to fix it; failed behaviour checks with their
message; accepted exceptions; coverage (every template, how many addresses
were found, which were checked and why, where they were found, broken links);
what axe could not decide; notes from the checks; advice; and what automated
checks cannot cover.

## The manual tier

### The review pack — `npm run a11y:review`

`scripts/a11y-review.ts` opens one page of each template (`--samples 3` for
more, `--paths /,/contact` for specific ones, `--base-url` for a deployed
preview) and writes `a11y-review/index.html` — a single, accessible, RTL page
that gathers what a person has to judge:

- screenshots as designed, at 320px, with 200% text and spacing, in high
  contrast;
- the page's title and language; its headings as an outline (skipped levels
  flagged); its landmarks;
- every image with a thumbnail and its alt text (missing, file-name-like or
  very long alt flagged; an empty alt is shown as decorative, for the reviewer
  to confirm, not flagged as a fault — unless the image is all its link has);
- every link (vague text such as "קראו עוד", the same text to different
  places, new windows without warning, documents flagged); buttons and their
  state; form fields with their labels and `autocomplete` (personal fields
  without it flagged); video, audio and frames (no captions track, autoplay,
  no title flagged); tables; passages in another language without `lang`;
- the keyboard focus order, as a list and as numbered badges drawn on the page;
- the accessibility tree (Playwright's ARIA snapshot) — roughly what a screen
  reader reads, in order;
- axe's findings for the page, including what it could not decide;
- the checklist (`scripts/qa/manual-checklist.ts`): site-wide checks once, and
  for each page only the checks that apply to what it contains — each with
  how to do it, its WCAG criteria, a result (לא נבדק / עובר / נכשל / לא רלוונטי)
  and notes. Kept in the browser; exported as Markdown or JSON for the record
  and for the statement's "what was checked".

CI builds the pack for every run (`accessibility-review-pack` artifact). It
never fails the build: it is a working aid, and says so.

### What a person checks

Site-wide, on the key journeys (home, a service, the contact form, the
statement): a full journey with the keyboard alone; the same journey with a
screen reader (NVDA with Chrome or Firefox, VoiceOver with Safari on a Mac or
iPhone, TalkBack with Chrome on Android); browser zoom to 200% and 400%; every
toolbar state alone and together; contrast where tools cannot measure (text
over images, control borders, the focus ring); portrait and landscape;
consistency of navigation and help between pages; motion and flashing; the
statement's accuracy; and the admin as far as it is used (sign-in with a
password manager, adding and publishing with the keyboard).

Per page, where it applies: the page title; whether the heading outline
describes the page; reading and focus order; whether each alt text says what
the image adds; whether each link's purpose is clear; information that relies
on colour, shape or position; passages in another language; form labels,
instructions, autocomplete, error suggestions and redundant entry; menus and
dialogs with a screen reader; captions, transcripts and autoplay; table
headers; downloadable documents.

### Established tools for the manual work

The template builds none of these; use them alongside the pack:
**axe DevTools** or **Accessibility Insights for Web** (its guided assessment
walks through WCAG AA) in the browser; **WAVE** for a visual overlay of
structure; **Colour Contrast Analyser** (TPGi) for contrast over images;
**HeadingsMap** for the outline; and the screen readers above. Third-party
"accessibility overlay" widgets are not tools — they are refused by the CSP
and fix nothing in the markup.

## WCAG 2.2 AA: what is covered how

**Automated** — a check fails the build when the criterion's measurable part
fails. **Partly** — something is checked automatically, and a person must
still judge. **Manual** — only a person can check it; the review pack helps
where noted. "Automated" never means "conforms": it means the measurable part
is checked on the pages and states the suite visits.

| Criterion | Level | Coverage | By |
|---|---|---|---|
| 1.1.1 Non-text content | A | Partly | axe (`image-alt`, `svg-img-alt`, `role-img-alt`, `input-image-alt`…): an alternative exists. Whether it is right: manual — every image is in the pack with its alt |
| 1.2.1–1.2.5 Audio and video | A/AA | Manual | axe `video-caption` checks that a `<video>` has a captions track; whether captions, transcripts and descriptions exist and are right: manual — the pack flags media without a captions track, autoplay, missing controls |
| 1.3.1 Info and relationships | A | Partly | axe structure rules (lists, tables, labels, ARIA parents), enforced heading order and landmarks, form errors linked to their fields. Whether the structure matches the meaning: manual |
| 1.3.2 Meaningful sequence | A | Manual | the pack's accessibility tree and focus map |
| 1.3.3 Sensory characteristics | A | Manual | checklist |
| 1.3.4 Orientation | AA | Manual | axe's `css-orientation-lock` is experimental and not run; turn a phone |
| 1.3.5 Identify input purpose | AA | Partly | axe `autocomplete-valid`; the pack flags personal fields without `autocomplete` |
| 1.4.1 Use of colour | A | Partly | axe `link-in-text-block`; the rest manual |
| 1.4.2 Audio control | A | Partly | axe `no-autoplay-audio`; the pack flags autoplay |
| 1.4.3 Contrast (minimum) | AA | Automated, with gaps | axe `color-contrast` on every scan, in high contrast and with every adjustment; `site:check` measures the palette's pairs. Text over images and gradients: axe cannot decide — listed for manual review |
| 1.4.4 Resize text | AA | Partly | no sideways scroll with text at 150% and spacing on; zoom never blocked (axe `meta-viewport`, unit guard). Browser zoom to 200%: manual |
| 1.4.5 Images of text | AA | Manual | |
| 1.4.10 Reflow | AA | Automated | no sideways scroll at 320px on every sample, desktop and phone projects; 400% browser zoom: manual |
| 1.4.11 Non-text contrast | AA | Partly | `site:check` measures the control and border pairs listed in `contrast.ts`; the focus ring and graphics: manual |
| 1.4.12 Text spacing | AA | Partly | axe `avoid-inline-spacing`; the toolbar's spacing (the criterion's letter and word spacing, line height 1.8 — paragraph spacing is not set) under axe and the reflow check; clipped text: manual |
| 1.4.13 Content on hover or focus | AA | Manual | |
| 2.1.1 Keyboard | A | Partly | every visible control reached with Tab; menus, dialogs and disclosures opened with Enter; axe `scrollable-region-focusable`; whole journeys: manual |
| 2.1.2 No keyboard trap | A | Automated | focus that does not move on Tab fails; dialogs must close on Escape |
| 2.1.4 Character key shortcuts | A | Manual | |
| 2.2.1 Timing adjustable | A | Partly | axe `meta-refresh`; the rest manual |
| 2.2.2 Pause, stop, hide | A | Partly | the toolbar's and the system's motion settings stop every animation (`accessibility.spec.ts`); script-driven motion stops with the toolbar in this tab or another and with the system setting, on the reference component (`motion.spec.ts`); axe `blink`, `marquee`; the site's own carousels and video: manual |
| 2.3.1 Three flashes | A | Manual | |
| 2.4.1 Bypass blocks | A | Automated | the first Tab stop on every template is a skip link to an existing target; axe `bypass` |
| 2.4.2 Page titled | A | Partly | axe `document-title`; whether it describes the page: manual (the pack shows it) |
| 2.4.3 Focus order | A | Partly | dialogs take focus and give it back; the order itself: manual (focus map) |
| 2.4.4 Link purpose (in context) | A | Partly | axe `link-name`; vague, duplicate and new-window links flagged in the pack |
| 2.4.5 Multiple ways | AA | Manual | |
| 2.4.6 Headings and labels | AA | Partly | axe `empty-heading`, label rules; whether they describe: manual |
| 2.4.7 Focus visible | AA | Automated | a focus ring on every Tab stop of every template; survives forced colours |
| 2.4.11 Focus not obscured (minimum) | AA | Automated | no Tab stop's centre covered by the sticky header or floating controls |
| 2.5.1 Pointer gestures | A | Manual | |
| 2.5.2 Pointer cancellation | A | Manual | |
| 2.5.3 Label in name | A | Partly | axe `label-content-name-mismatch`; the pack lists every control's name |
| 2.5.4 Motion actuation | A | Manual | |
| 2.5.7 Dragging movements | AA | Manual | the admin's reordering has buttons |
| 2.5.8 Target size (minimum) | AA | Automated | axe `target-size` on every scan |
| 3.1.1 Language of page | A | Automated | axe `html-has-lang`, `html-lang-valid`; `lang="he" dir="rtl"` asserted |
| 3.1.2 Language of parts | AA | Partly | axe `valid-lang`; the pack lists Latin passages without `lang` |
| 3.2.1 On focus, 3.2.2 On input | A | Manual | |
| 3.2.3 Consistent navigation, 3.2.4 Consistent identification | AA | Manual | one shared layout makes it likely; checklist |
| 3.2.6 Consistent help | A | Manual | |
| 3.3.1 Error identification | A | Automated | every form sent empty: fields marked invalid with their error linked; the admin editor too |
| 3.3.2 Labels or instructions | A | Partly | axe `label`, `select-name`…; whether they are clear: manual |
| 3.3.3 Error suggestion | AA | Manual | |
| 3.3.4 Error prevention | AA | Manual | |
| 3.3.7 Redundant entry | A | Manual | |
| 3.3.8 Accessible authentication (minimum) | AA | Manual | the admin sign-in |
| 4.1.2 Name, role, value | A | Partly | axe ARIA and name rules; `aria-expanded` follows menus and disclosures; switches are `aria-pressed`; with a screen reader: manual |
| 4.1.3 Status messages | AA | Partly | form errors focused or announced; the toolbar's reset announced; with a screen reader: manual |

(4.1.1 Parsing is obsolete in WCAG 2.2 and not checked.)

## Extending the checks

- **A new page or content type** — nothing to do: its page file is a template,
  its entries are found, `qa:fixtures` generates its edge cases.
- **An address no link reaches** (a thank-you page, a filtered listing) —
  `extraPaths`, with the reason.
- **A template that cannot be checked automatically** — `skipTemplates`,
  with the reason and how it is checked instead. `site:check` refuses one
  that names no template.
- **A new component** — use native elements or the ARIA patterns
  (`aria-expanded` + `aria-controls`, `role="dialog"`, `role="tablist"`), and
  the interactive spec exercises it by itself.
- **A state discovery cannot reach** — a test of your own, with the same
  helpers and the same report. For example, for a filter panel a site added:

```ts
// tests/e2e/a11y-site.spec.ts
import { expect, test } from '@playwright/test';
import { audit, report, settle } from './helpers/axe';

test('the services filter, open, passes axe', async ({ page }, testInfo) => {
  await page.goto('/services');
  await page.getByRole('button', { name: 'סינון' }).click();
  await settle(page);
  const { violations } = await audit(page, testInfo, '/services with the filter open', { state: 'filter open' });
  expect(violations, report('/services with the filter open', violations)).toEqual([]);
});
```

A file named `a11y-*.spec.ts` is part of `npm run test:a11y` and its
behaviour failures are listed in the report.

## Why components are found by their ARIA roles

The interactive checks look for components by their ARIA roles and states
(`aria-expanded` with `aria-controls`, `role="dialog"`, `role="tablist"`),
not by class names or file names. A site may redraw every component; as long
as it follows the ARIA patterns, it is checked the same way without a change
to the tests — and a component that does not follow them is a defect for
screen-reader users too (see "Limitations").

## Limitations

- **The suite checks the pages and states it visits.** Sampling covers the
  kinds of content found; a page whose problem is in its words, not its
  structure, is not singled out. `A11Y_FULL_SCAN=1` before hand-over narrows
  this gap; the manual review closes it.
- **axe cannot judge meaning**, and cannot measure text over images or
  gradients.
- **The keyboard walk stops at 80 stops**; on a longer page the rest is not
  checked for reachability (the report says so for that page).
- **"Covered" in the keyboard check is the element's centre**; a partly
  covered element is the person's to spot (2.4.11 allows partial obscuring).
- **Forms are sent empty only**; invalid values, success messages and the
  no-JavaScript path are covered for the reference form and the contact form
  by `forms.spec.ts`, not for every form.
- **The admin is scanned, not exercised**: one state per screen, desktop only.
- **A component without ARIA state** (a `div` opened by a click handler) is
  invisible to the interactive checks — and to a screen reader, which is the
  defect to fix.
