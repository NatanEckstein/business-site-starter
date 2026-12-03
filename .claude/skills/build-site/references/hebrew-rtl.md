# Hebrew and RTL, properly

RTL is not `dir="rtl"` plus hope. The document direction is already set from
Site Settings; what follows is everything else.

`npm run test` fails on the mechanical mistakes (physical direction utilities,
missing bidi isolation). The judgement calls below are yours.

---

## Layout

**Use logical properties everywhere.** They mirror by themselves.

| Instead of | Use |
|---|---|
| `ml-4` / `mr-4` | `ms-4` / `me-4` |
| `pl-6` / `pr-6` | `ps-6` / `pe-6` |
| `text-left` / `text-right` | `text-start` / `text-end` |
| `left-0` / `right-0` | `start-0` / `end-0` |
| `border-l` / `border-r` | `border-s` / `border-e` |
| `rounded-l-lg` | `rounded-s-lg` |

Never reach for `style={{ insetInlineStart: … }}` instead: the CSP refuses
every style attribute, so it renders in development and silently disappears
from the server-rendered page. An arbitrary value is still a class:
`start-[-9999px]`, `end-[0.7rem]`; a value known only at request time goes
through `scopedStyle` + `<ScopedStyles>` (`@core/security/style`).

When you genuinely need one direction — a mirrored icon, a chart axis — use the
`rtl:` and `ltr:` variants explicitly. That is a decision, not an accident, and
the lint rule allows it.

**Reading order.** In Hebrew the eye starts at the top right. The most important
thing goes at the inline start. A two-column split puts the text where the eye
lands and the image on the far side.

**Do not mirror everything.** Media controls (play, rewind), progress bars that
represent time, charts with a time axis, and phone numbers stay LTR. A clock
does not run backwards in Hebrew.

---

## Mixed Hebrew and English

This is where RTL sites break, and it is very visible.

A Latin word inside a Hebrew sentence is a separate bidi run. Without
isolation, trailing punctuation jumps to the wrong side and parentheses invert.

```tsx
// Wrong: the closing bracket lands on the wrong side
<p>אנחנו עובדים עם (Google Ads) כבר חמש שנים.</p>

// Right
<p>אנחנו עובדים עם <Ltr>(Google Ads)</Ltr> כבר חמש שנים.</p>
```

Use the helpers in `src/site/components/primitives.tsx`:

- **`<Ltr>`** — a Latin word, a brand name, a URL, an e-mail address.
- **`<Num>`** — a number, a price, a phone number, a date. Keeps the digits LTR
  with tabular figures so columns line up.
- **`className="bidi-plain"`** — user-supplied text whose language you do not
  know (a submitted name, a customer's message). `unicode-bidi: plaintext` lets
  the browser decide per paragraph.
- **`dir="auto"`** on any input or display of user-entered text.

Numbers in Hebrew read left-to-right, but a phone number written as
`050-1234567` also needs `dir="ltr"` or the hyphens move.

---

## Typography

- Hebrew has no capitals, so **size and weight carry all the hierarchy.** Make
  the jumps bigger than you would in English.
- Hebrew has no ascenders or descenders, so lines look tighter. **Give it more
  line-height** — 1.6 to 1.75 for body text.
- **Nikud** (vowel points) needs extra line-height again. Avoid it except where
  it is genuinely needed.
- **Avoid ALL-CAPS styling** — meaningless in Hebrew, and `uppercase` on mixed
  text mangles the Latin half.
- **Justified text is worse in Hebrew** than in Latin. Use `text-start`.
- **Quotation marks**: Hebrew uses ״ (gershayim) for abbreviations and
  ׳ (geresh) — not the Latin " and '. For the mandatory ban on em dashes in
  agent-authored site text and replacement choices, follow `copywriting.md`.

---

## Forms

- Labels above inputs, aligned to the start.
- The required marker goes after the label text, which in RTL means to its
  left — using `<span>` order, not positioning.
- **Inputs that hold LTR data** — e-mail, URL, phone, slugs, codes — get
  `dir="ltr"` with `text-align: start`, so the text reads correctly but the
  field still belongs to the Hebrew form. The `ltr: true` flag on a field
  definition does this.
- Error messages under the field, in Hebrew, saying what to do — not "invalid
  input".
- `autocomplete` attributes matter more here, because typing Hebrew on a phone
  keyboard is slower.

---

## Icons and directional affordances

- **Mirror**: arrows, chevrons, back/forward, "next", indentation, send.
- **Do not mirror**: clocks, checkmarks, magnifying glasses, the WhatsApp and
  phone glyphs, logos, play buttons.

The `Icon` component mirrors `arrow`, `chevron` and `external` automatically.
Add to that list in `src/site/components/Icon.tsx` when you add a directional
icon.

A "back" chevron in Hebrew points **right**. Getting this backwards is the most
common RTL bug and users notice immediately.

---

## Content the owner writes

The admin is Hebrew and RTL throughout. When you add a field, its `label`,
`help` and `placeholder` are Hebrew — and the help text is written for someone
who has never heard of a meta description.

---

## Checks

```bash
npm run test          # fails on physical utilities and missing bidi isolation
npm run test:e2e      # checks dir/lang on the real document
```

Then look at it at 375px wide, with a Hebrew sentence containing an English
brand name, a price and a phone number. That single line catches most of what
automated checks cannot.
