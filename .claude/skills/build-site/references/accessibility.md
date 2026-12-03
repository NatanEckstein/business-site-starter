# Accessible, and still designed

Accessibility is part of building the site, not a pass at the end and not a
widget on top. It also does not mean a plain site: motion, depth, glow,
expressive type and micro-interactions all stay. What changes is that each of
them is **readable, operable and controllable** — by keyboard, by screen
reader, at 200% text, in high contrast, with motion stopped, on a phone.

The engineering target is WCAG 2.2 AA, which is what the Israeli standard
(IS 5568) builds on. Treat it as a target to verify, never as a claim to make:
nothing in the site or the statement says the site conforms unless someone
actually checked it.

## What the template already does — do not rebuild it

| Piece | Where | What it gives every site |
|---|---|---|
| Accessibility toolbar | `@core/a11y`, mounted in `src/app/(site)/layout.tsx` | Text size 90–200%, high contrast, highlighted links, animation stopped, text spacing, readable font, reset. Stored in the visitor's browser, applied before the first paint |
| High contrast | `@core/a11y/theme`, emitted by `ThemeStyle` | A 7:1 palette derived from *this* site's brand colour — on the toolbar switch and on the system's `prefers-contrast: more` |
| Focus ring | `src/styles/globals.css` | An outline, so no `shadow-*` utility and no forced-colours mode removes it |
| Keyboard path | site layout | Skip link first, the toolbar shortcut second |
| Floating controls | `src/site/components/FloatingControls.tsx` | WhatsApp, toolbar and theme buttons stacked per corner, never overlapping |
| Reduced motion | `globals.css`, `a11y.css`, `motion-ok:`/`motion-off:` | The system preference and the toolbar switch both stop animation |
| Statement | `/accessibility`, Settings → נגישות | Status, measures, checks done, limitations, contact — from Settings, never claiming more than was set |
| Checks | `npm run verify`, `npm run test:a11y`, `npm run a11y:review` | jsx-a11y lint, palette contrast, every page template under axe-core, keyboard and reflow in a real browser, menus, dialogs and forms, the admin; a report; a manual review pack |

Settings → **נגישות** turns the toolbar off or moves it (automatic = the corner
without WhatsApp). Leave it on unless the business has a reason.

## Rules while designing

**Colour.** Every colour is a token. When the design puts text on a new
background — white on the accent, ink on a brand tint, text on a dark band —
add that pair to `src/site/theme/contrast.ts`. `npm run site:check` then
measures it on every run; a pair below 4.5:1 (3:1 for large text and control
borders) fails the check. Do not estimate contrast by eye.

**Size in rem, height as a minimum.** Text size works by changing the root font
size, so anything sized in `rem` grows with it. A font size in `px`, or a
fixed `h-*` on something that contains text, is what clips at 200%. Use
`min-h-*` and let containers grow.

**Motion through the two variants.** `motion-ok:` animates only when neither
the system nor the toolbar asked to stop; `motion-off:` is the still
alternative. Tailwind's own `motion-safe:`/`motion-reduce:` hear only the
system and are refused by the tests. Every CSS animation and transition is
also cut short globally when either asks, so an entrance animation must end in
a readable state (`both` fill mode, content visible at the end). Motion driven
by script — a carousel, a counter, a scroll effect — is stopped by no CSS:
a client component reads `useMotionReduced()` from
`@core/a11y/useMotionReduced` and moves only while it is `false`. It follows
the toolbar in this tab, the toolbar in another tab of the site, and the
system setting changing while the page is open. Code outside React reads
`motionReduced()` inside a `subscribePreferences()` listener (both in
`@core/a11y/store`). Never listen for the `site:a11y` event alone: it fires
only for the toolbar in this tab, so whatever relies on it keeps moving after
the visitor stopped motion anywhere else. Video that plays by itself is paused
for the visitor; give it visible controls anyway.

**Content that changes by itself** — a rotating gallery, quotes that take
turns, a strip of logos, a ticker — also follows these rules (WCAG 2.2.2):

- While it changes by itself, a visible control *inside the component* stops
  it, with an accessible name ("עצירת ההחלפה" / "המשך ההחלפה").
- It waits while the pointer or the keyboard focus is inside it, and while the
  tab is in the background (`document.hidden`).
- With motion stopped (`useMotionReduced()`), nothing changes by itself; moving
  by hand (previous, next, the dots) keeps working.
- While it changes by itself, its live region is `aria-live="off"`; when it
  stands still, a change made by hand is announced (`polite`).
- The toolbar's "עצירת אנימציות" is a site-wide setting inside a dialog, and
  nothing in its name says it stops a gallery. It is a second way to stop the
  component, never a replacement for the control in it.

`src/app/qa/motion/RotatingFixture.tsx` is the smallest component that does
all of this, and `tests/e2e/motion.spec.ts` checks it with a fake clock. A
site component that rotates gets the same test, pointed at its own page.

**Fonts through tokens.** Set families in `theme.fonts`. The "readable font"
switch replaces the tokens, so a family hard-coded in a class escapes it.

**Effects keep their legibility.** Text over a photo or a gradient gets a
solid panel or a scrim — axe cannot measure it, so it is on you. Glass, blur
and glow are decoration around text, never under it.

**Floating things go in the dock.** A new floating button is a child of
`FloatingControls` in the layout, not `fixed` on its own. A test refuses the
latter.

**No effect on what holds a fixed layer.** A `transform`, `filter`,
`backdrop-filter` or `perspective` (`backdrop-blur`, `blur-*`, `translate-*`,
`scale-*`, `rotate-*`, an animation that ends on a transform), `will-change`
of one of them, or `contain: paint`/`layout`, makes its element the box every
`position: fixed` element inside it is placed in. On the header, the mobile
menu then opens squeezed into the header's strip; on a wrapper of the page,
the floating dock scrolls away with it. Put a see-through, blurred background
on a layer of its own inside the element, as `src/site/sections/Header.tsx`
does, never on the element itself. `a11y-interactive` fails on it.

## Rules while building

- **Native first.** `<button>` for actions, `<a>` for navigation,
  `<details>` for disclosure; a dialog traps focus and closes on Escape (see
  `src/site/sections/MobileNav.tsx`). A clickable `<div>` fails lint.
- **One `<h1>` per page, headings in order.** Style is a class; the level is
  the outline. axe fails a skipped level.
- **Images:** `alt` that says what the image shows for this page, or empty
  for decoration. A logo's alt is the business name. The owner marks each
  image in the media library as meaningful (with a description) or
  decorative; that is the image's default, not its meaning everywhere. Where
  your design uses a picture as decoration — a thumbnail beside the title it
  illustrates, inside the same link; a background — pass `decorative` to
  `SiteImage`, as `ServiceList` does, so the same image can carry its
  description on its own page and be skipped in the list. Text the code
  already knows, like the business name for the logo, can be passed as
  `alt`; a description of a picture belongs in the library, not in code.
- **Icons that act alone** need a name (`aria-label`, or visually hidden text).
- **Forms** use `SiteForm`: labels, help and errors are already wired, every
  field kind has its own control (a checkbox, a group with a legend, a date
  picker, a number with its unit and range), errors are summarised at the top
  with a link to each field and focus moved there, and the form works without
  JavaScript.
- **Never** `outline: none` without a replacement, a positive `tabIndex`, or a
  viewport that blocks zoom. The tests refuse all three.
- **No overlay products.** Third-party "accessibility widgets" add scripts,
  break the CSP and fix nothing in the markup. The toolbar here is not a
  substitute for the rules above either.

## Checking

The details are in `docs/ACCESSIBILITY-TESTING.md`; the moments are these:

```bash
npm run verify       # every change: lint (jsx-a11y), types, unit tests, site:check (palette contrast, the a11y config)
npm run qa:fixtures  # once per test database: a "rich" and a "minimal" entry for every content type with pages
npm run test:a11y    # before hand-over and in CI: every page template, menus, dialogs, forms, the toolbar, the admin
npm run a11y:review  # before hand-over: the manual review pack, a11y-review/index.html
```

**Nothing to register.** The browser suite finds every page file under
`src/app/(site)` and the addresses that use it, and checks a few chosen to
cover each template's variety (`A11Y_FULL_SCAN=1` for all of them before
hand-over). A template nothing uses fails until it has content. Only what no
link reaches goes into `extraPaths` in `src/site/accessibility-checks.ts`.

**Components are found by their ARIA, not their names.** A menu button with
`aria-expanded` + `aria-controls`, a `role="dialog"`, a `role="tablist"` is
opened and checked by itself. One that exposes no state is invisible to the
checks — and to a screen reader, which is the bug.

**Read `a11y-report/report.md`.** Each blocking finding appears once, with
every page and state it was seen on, the element, and how to fix it. Fix it;
if it truly cannot be fixed now, record it as an exception in
`src/site/accessibility-checks.ts` — rule, where, a real reason, a review date
within a year — and say the same in the statement's known limitations. Never
switch a rule off, never weaken a check. axe's "needs manual review" items
(text over images, colours behind translucent layers) are in the report too:
look at each.

**What only a person can check** — do these on the real site, on the key
journeys at least (home, a service, the contact form, the statement):

- **Each toolbar state, separately and together:** text at 200%, high
  contrast, links highlighted, animation stopped, spacing, readable font. Look
  for clipped text, overlapping elements, images or icons that vanish, and
  brand moments that break.
- **Keyboard only:** every control reachable, the order sensible, the focus
  always visible and never under the header or a floating button; menus and
  dialogs trap focus and close on Escape.
- **Screen reader** — NVDA with Chrome or Firefox on Windows, VoiceOver with
  Safari on a Mac or iPhone, TalkBack on Android: the page title, the
  headings list, the landmarks, link and button names out of context, the
  form's errors, the mobile menu, the toolbar's switches ("pressed").
- **Phone:** 375px and 320px, portrait and landscape, browser zoom to 200%.
- **Content:** alt text says the right thing; video has captions; PDFs are
  accessible or offered another way.

The review pack (`npm run a11y:review`) gathers most of this: screenshots in
each toolbar state, every image with its alt text, vague and duplicate links,
the heading outline, the focus order drawn on the page, the accessibility
tree — and the checklist, tailored to each page, where each check gets a result
and notes. Export it when done: it is the record of what was checked, and what
the statement may then say.

## The statement

`/accessibility` always exists. Its text is the `page` entry with the slug
`accessibility` (the owner edits it); under it, the parts from Settings →
נגישות. Before handover:

- **Status** (`מצב הבדיקה של האתר`): leave "טרם נבדק" unless a real check
  against the standard was done. "נבדק ונמצא תואם" is a legal statement.
- **What was checked:** tick only what you actually did in the checks above.
- **Known limitations:** anything not yet accessible, and the alternative way
  to get it.
- **Contact:** the person who handles accessibility requests. With nothing
  set, the statement falls back to the business phone and e-mail, then the
  contact form — it never promises details that are not there.
- **Physical access**, if customers visit a location.

Do not write compliance claims into the statement's text either. Whether a
business must publish a statement, and to what level, is a legal question for
the business; the template helps it answer honestly.
