# Accessibility

> **Reference** · How the accessibility features work. New here? Start with the [guides](README.md).

Every site built from this template gets two things: an accessibility
toolbar visitors can use, and a quality gate that finds a large share of
accessibility defects before the site is handed over. Neither replaces the
other, and neither replaces building the site accessibly in the first place —
which is what the build skill asks for
(`.claude/skills/build-site/references/accessibility.md`).

The engineering target is WCAG 2.2 AA, the basis of the Israeli standard
IS 5568. The template never claims a site meets it: that depends on the
design and content of the finished site, is for a real check to establish, and
for the owner to state.

## The pieces

```
src/core/a11y/
├── preferences.ts            the model: steps, switches, storage, attributes, the pre-paint script
├── store.ts                  the browser side: read/save/apply, system preferences, subscribePreferences(), motionReduced()
├── useMotionReduced.ts       the hook a component that moves with script reads: toolbar here or in another tab, and the system
├── color.ts                  WCAG contrast arithmetic
├── theme.ts                  the high-contrast palette and the toolbar's colour, from the site's tokens
├── a11y.css                  what each preference does to the page
├── AccessibilityBoot.tsx     the inline pre-paint script, with the request nonce
└── AccessibilityToolbar.tsx  AccessibilityShortcut, AccessibilityButton, AccessibilityPanel

src/site/
├── settings.ts                     Settings → נגישות
├── components/FloatingControls.tsx the dock every floating button lives in
├── theme/contrast.ts               the token pairs the site renders together, measured
├── accessibility-statement.ts      what the statement says, and where each part comes from
└── sections/AccessibilityStatement.tsx
src/app/(site)/accessibility/page.tsx
```

The engine part is the same for every site and is not edited to build one.
The site part is where a design meets it: the dock, the statement's wording,
and the list of colour pairs to measure.

## How a preference works

A preference lives in the visitor's browser (`localStorage`, key
`site.a11y.v1`) and nowhere else — the server never sees it. It is expressed as
attributes on `<html>`:

| Attribute | Effect (`a11y.css`, `theme.ts`) |
|---|---|
| `data-a11y-text="-1…5"` | root font size 90, 115, 130, 150, 175 or 200% of the visitor's own default |
| `data-a11y-contrast` | the high-contrast token values |
| `data-a11y-links` | every link underlined and framed (dashed; focus stays solid) |
| `data-a11y-motion` | every animation and transition cut to its end state; autoplaying video paused |
| `data-a11y-spacing` | line height 1.8, letter spacing 0.12em, word spacing 0.16em (WCAG 1.4.12) |
| `data-a11y-font` | display and body font tokens replaced with a plain system font |

Two things set those attributes, and they agree because they share
`preferences.ts`:

1. **`A11Y_BOOT_SCRIPT`**, inline at the top of `<body>`, before anything is
   painted — so a visitor with enlarged text never sees the page flash at the
   default on load. It is generated from the constants, and the unit suite
   runs it in a sandbox against `preferenceAttributes` for every kind of stored
   value, corrupt and hostile ones included.
2. **The React toolbar** (`store.ts`), which also follows other tabs and the
   system preferences.

Stored values are distrusted: unknown keys are dropped, a switch is on only for
a literal `true`, a step outside the range is the default.

### Text size without breaking layouts

The root font size changes, so everything sized in `rem` — text, spacing,
component heights — grows together. Nothing uses `transform: scale()` or
`zoom`, which would shrink the room the page has. Breakpoints are in `px` and
do not move, so layouts reflow within their columns: the header's minimum
height lets the menu wrap, long words break rather than push a column off
screen (`overflow-wrap: anywhere` while scaled). The browser suite checks every
page for sideways scrolling at 320px, and at 150% text with spacing on.

### High contrast from the brand

The site's colours are tokens, so high contrast is a second set of token values
(`accessibilityThemeCss`, appended by `ThemeStyle`): neutrals at 7:1 or more on
every surface, and the brand and accent ramps re-anchored on the brand colour
darkened only as far as 7:1 needs. Images, layout and the brand's hue survive.
It applies on the toolbar switch and whenever the system asks for more contrast
(`prefers-contrast: more`). A site with a dark palette gets a dark
high-contrast variant on the same selectors as the dark palette.

The toolbar's own colour is the brand colour, darkened only if white on it
would fall below 4.5:1. A pale brand colour picked in Settings is treated the
same way for the whole site's buttons (`readableBrandOverride`).

### The system's own preferences

`prefers-reduced-motion: reduce` stops animation with or without the toolbar
(`globals.css`); `prefers-contrast: more` applies high contrast. The toolbar
shows such a switch as on, says "פעיל לפי הגדרות המכשיר" and does not offer to
undo it. In forced-colours mode (Windows contrast themes) the focus ring is an
outline and survives; selected switches keep their check mark.

## The toolbar

- **Placement.** `AccessibilityShortcut` right after the skip link, so a
  keyboard user reaches the adjustments with the second Tab;
  `AccessibilityButton` in the floating dock; `AccessibilityPanel` last in the
  body. The two triggers share one state, and focus returns to whichever
  opened the panel.
- **The panel** is a modal dialog without a dimming backdrop — the page stays
  visible so each change can be judged as it is made. Focus moves into it,
  is trapped, Escape and a click outside close it. On a phone it is a bottom
  sheet; on a wider screen it opens above the button. It scrolls within the
  viewport at any text size.
- **Controls** are `aria-pressed` switches with descriptions, and a text-size
  stepper whose value is announced. A control at its limit is `aria-disabled`,
  not `disabled`, so focus is never lost. Reset is announced.
- **Look.** Surface, ink, lines, radius and fonts come from the site's tokens;
  the accent from the brand. No colour of its own.
- **Floating controls** all live in `FloatingControls`: a column per bottom
  corner, so nothing overlaps. The footer leaves room under its last row and
  `scroll-padding` keeps a focused element clear of the sticky header and the
  dock (WCAG 2.4.11).
- **Settings → נגישות**: on or off, and the corner (automatic is the one
  without WhatsApp). Switching it off removes the pre-paint script too, so a
  visitor's old choice is not applied with no way to undo it.

The toolbar is a convenience on top of an accessible site, not a way to make
an inaccessible one acceptable. The statement says so in its own words.

## The statement

`/accessibility` is a fixed route, so the toolbar and the footer can always
link to it. Its text is the `page` entry with that slug when there is one
(created by the starter seed, edited by the owner like any page — a page from
an older seed keeps showing as written); with none, a short honest default.
Under the text, from Settings → נגישות:

- **status** — "טרם נבדק" by default; "נבדק ונמצא תואם" only if the owner sets it;
- **measures built into the site**, and what the toolbar offers (only when on);
- **what was checked** — only the checks the owner ticked;
- **known limitations** and **physical access**, when written;
- **contact** — the accessibility contact; otherwise the old free-text
  `legal.accessibilityContact` (now hidden, kept so its value is not lost);
  otherwise the business phone and e-mail; otherwise the contact form. Never a
  promise of details that are not on the page;
- **last updated** — the date set, or the page's last publish.

## Security

No CSP change. The pre-paint script carries the request nonce like any other
inline script the site renders; nothing uses `eval`, `new Function` or
`'unsafe-inline'`; styles are classes, and the few values set from script go
through the CSSOM, which the policy does not govern. Nothing is fetched from a
third party. The e2e suite asserts zero CSP violations while every switch is
used.

## Checking

The full account — how pages are found, what each check proves, what fails
the build, the report, the manual review pack, and a WCAG 2.2 AA coverage
matrix — is [ACCESSIBILITY-TESTING.md](ACCESSIBILITY-TESTING.md). In short:

| Tier | Command | When | What |
|---|---|---|---|
| Fast | `npm run verify` | every change, CI | jsx-a11y's recommended rules as errors (`eslint.config.mjs`); palette contrast and the accessibility config in `site:check`; `tests/accessibility.test.ts`: the model, the pre-paint script, the stylesheet, contrast, high contrast, settings, the statement's fallbacks, markup guards (no positive `tabIndex`, no zoom lock, outline focus ring, no self-positioned floating control, motion variants); `tests/accessibility-checks.test.ts`: discovery, sampling, fixtures, exceptions |
| Browser | `npm run test:a11y` (part of `npm run test:e2e`) | before hand-over, CI | Every page template, **found from the page files, not listed**: axe-core WCAG 2.0–2.2 A/AA plus enforced best practices on a few addresses chosen to cover each template's variety (`A11Y_FULL_SCAN=1`: all of them), with edge-case content from `npm run qa:fixtures`, as designed and with every adjustment on; keyboard (skip link first, focus ring on every stop, nothing obscured, no trap, every control reachable); reflow at 320px and at 150% text. Every menu, dialog and disclosure opened from the keyboard and scanned open; every form sent empty and scanned with its errors; tab lists. The toolbar itself, high contrast, forced colours. The admin: every screen and the editor's errors, at WCAG A/AA |
| Report | every Playwright run | CI summary and artifact | `a11y-report/report.md`: blocking findings grouped by rule, coverage, accepted exceptions, what axe could not decide |
| Manual | `npm run a11y:review`, then a person | before hand-over | the review pack (screenshots in each toolbar state, outline, alt texts, links, focus order, accessibility tree) and a checklist tailored to each page; a screen reader and the keyboard on the key journeys |

**How axe results are read** (`tests/e2e/helpers/axe.ts`): a violation of a
WCAG A/AA rule, or of a listed best practice, fails with the rule, impact,
element and fix (in the admin, best practices are advice). "Incomplete"
results — text over an image, colour behind a translucent layer — are the
tool's limit, not a defect: they never fail, and each is in the report as
"needs manual review". Rules are never switched off quietly: a violation
accepted for now is an exception in `src/site/accessibility-checks.ts` with a
reason and a review date, listed in every report; `KNOWN_LIMITATIONS` holds
rules switched off because of the tool (empty today).

## Known limitations

- **Automated checks find part of the problem.** Meaningful alt text, reading
  order, the sense of a heading, whether an animation is too much: manual.
- **Text over images and gradients** cannot be measured by axe.
- **The dark high-contrast variant** changes neutrals only; a dark palette's
  brand and feedback colours stay as designed and are the designer's to check.
- **Animated GIFs** cannot be stopped from CSS; use video with controls.
- **The toolbar's text size** does not move breakpoints the way browser zoom
  does; at the extremes on the narrowest screens long words break mid-word
  rather than scroll sideways. Browser zoom remains available and works.
- **The admin** gets the same focus ring and lint rules and a basic browser
  check (every screen scanned once, the editor's errors), not the public
  site's full treatment: no toolbar states, no reflow sweep, desktop only.
