# The admin

> **Reference** · The admin the business owner uses. New here? Start with the [guides](README.md).

The admin is what the business owner uses every week after hand-over, so it is
built as a product, not as a set of database screens. Everything in it is
Hebrew and right-to-left, and every field explains itself to someone who is
not technical.

## Screens

The sidebar (desktop) and the menu screen (phone) come from one definition,
`src/core/admin/navigation.ts`; content types appear in the order
`src/site/content-types` lists them.

| Screen | What it is for |
|---|---|
| **לוח בקרה** (`/admin`) | The launch-readiness card and, until the site is launched, "איך בונים את האתר": the two ways on (an AI agent designing in code, or the ready design filled in here), what is fixed in code and what is managed here, with links to the guides. Then new enquiries, the latest enquiries, and how much of each content type exists and is still a draft |
| **פניות** (`/admin/inbox`) | Every enquiry, by status (new, in progress, done, not relevant, spam), with search and CSV export. One enquiry: the fields under the form's labels, call / WhatsApp / e-mail actions, status, internal notes, removing personal details, deleting, the page it was sent from, and where its **e-mail notification** stands (sent, waiting for a retry, failed, or e-mail not configured) |
| **ניהול תוכן** (one entry per content type) | List with search and status filter, quick publish/unpublish, manual ordering where the type allows it; the editor (content, "הופעה בגוגל" and "כתובת ומצב" tabs), save draft, preview, publish, version history with restore |
| **מדיה** | Every image and document. Uploading or editing an image asks whether it is **meaningful** (a description is required) or **decorative** (no description, `alt=""`), with a short guide to a good description; only an image that is neither described nor marked decorative is reported as missing one. Before a file is deleted, the entries that use it are listed |
| **קידום בגוגל** (`/admin/seo`) | Which pages are ready for search and which need work, the site's visibility, and the redirects (from old addresses to current ones) |
| **הגדרות האתר** | Business details, contact, menus, Google defaults, listing pages, brand colour and favicon, social links, accessibility toolbar and statement, legal, retention, language and direction |
| **הגדרה ראשונית** (`/admin/setup`, in the menu under הגדרות) | The guided setup: business details, look, contact, Google defaults, menus — with progress. A step with nothing required counts as done only once something in it was set. A note tells whoever builds with an AI agent that they may skip it |
| **ייצוא נתונים** (`/admin/export`) | Two downloads: enquiries as CSV and the site's content as JSON (below) |
| **מצב המערכת** (`/admin/system`) | **מסדי הנתונים** first: whether the databases were prepared, and the button that prepares them — stamps, schema, starter content once — or applies a later schema upgrade (`src/core/db/prepare.ts`; the same work and checks as `npm run bootstrap` and `npm run db:seed`). Then health checks, environment variables (presence, never values), scheduled maintenance (latest runs step by step, run now, how it is scheduled), suspicious attempts in the last 24 hours, the audit log |

## Principles it follows

**An actionable queue comes first.** The attention panel at the top of every
admin screen lists what needs a decision: unfinished setup, new enquiries,
system checks that need an action. A settings item links to
`/admin/settings?group=…&field=…`, which opens the group and focuses the
input.

**Editing starts at once; launch waits for readiness.** The setup wizard is
offered, never forced: the owner can write and publish content before
finishing it. A new site starts hidden from search engines. The dashboard's
**מוכנות להשקה** card lists what is done and what is open — business details
and a way to reach the business, a published home page, published content that
still validates, a form that reaches the inbox, no open deployment errors (all
required), and e-mail notifications, the contact page and a privacy policy
(recommended) — and offers **השקת האתר** when nothing required is open. The
server checks the same list again (`src/core/content/readiness.ts`), whether
the switch is pressed on the dashboard or in Settings.

**Setup rules live with the settings.** In `src/site/settings.ts`,
`setupOrder` selects and orders the wizard's groups, `setupAnyOf` defines
alternatives (one of phone, e-mail, WhatsApp), a field's `setup` is `required`
or `recommended`, and `setupMissingValues` marks placeholder defaults that do
not count as filled in ("שם העסק", and the example site's "עסק לדוגמה").
`src/core/content/setup.ts` evaluates them for the wizard, the attention panel
and the launch list alike.

**Draft and publish are visible and honest.** The state shows in the list and
the editor. Saving a draft says "עדיין לא באתר"; publishing says the change is
live. Restoring a version brings it back as a draft — it reaches the site only
when published. The history names who saved each version: an admin by e-mail,
content loaded from code as "תוכן מהקוד" (`docs/CONTENT-FROM-CODE.md`). Once
the owner saves a change to a page that came from code, the next load from
code leaves it alone unless the developer overwrites it deliberately — and
then the owner's version is still here to restore.

**Preview is the real page.** `/api/preview` turns on draft mode for a
signed-in admin, and the public route renders from the working copies —
relations included — with a banner and a one-click exit. A visitor without a
session still gets a 404 for an unpublished page.

**An enquiry is never lost to e-mail.** It is stored before any e-mail is
sent; the e-mail is retried; the enquiry page says where the e-mail stands,
and says plainly when e-mail is not configured at all. The notification uses
the visitor's address as Reply-To.

**Guidance where the decision happens.** The SEO panel in the editor shows the
Google result and the share card, counts characters against the recommended
range and explains each finding with an action.

**Nothing to type that the system already knows.** Wherever a link is set — a
menu item, a button, a canonical address, a redirect — the destination is
chosen by name from the pages that exist, with the business's phone, WhatsApp
and e-mail offered as named actions. A custom address stays available.

**Unsaved work is not lost quietly.** Every editing screen registers its dirty
state; leaving the page or following a link asks first.

**Empty states teach.** A content type with nothing in it explains what it is
for. The services and blog empty states say that the listing and its menu link
appear on the site once something is published.

**Nothing technical without a reason.** Ids, tables and internals stay
hidden. The System screen is the one place technical detail belongs, and it
says so.

## Data export

Both downloads are plain GET requests to the admin API and need an admin
session (`src/core/export/data.ts`).

| Download | Contains |
|---|---|
| **פניות (CSV)** — `/api/admin/v1/export/submissions` | One row per enquiry (deleted ones excluded): id, form, date, status, name, contact, the page it was sent from, marketing consent, and one column per form field under its label. UTF-8 with a byte-order mark, so Excel opens Hebrew correctly; a cell that a spreadsheet would read as a formula is prefixed so it stays text. |
| **תוכן האתר (JSON)** — `/api/admin/v1/export/content` | The settings, every entry of every content type with its status (drafts included), and the index of public media files with their addresses, alt text and whether the owner marked each image decorative. |

Neither contains a secret, a session or source code. Uploaded files stay in
storage; the JSON lists their public addresses. There is **no importer**: the
JSON is a readable backup and a starting point for moving the content
elsewhere, not a format the template reads back. Every export is recorded in
the audit log.

## Extending it

The admin generates itself from the field definitions: adding a content type
adds a sidebar entry, a list, an editor and an API resource with no admin code
(`docs/ADDING-A-CONTENT-TYPE.md`). A screen that genuinely needs custom
behaviour is an engine change — see `docs/CORE-BOUNDARIES.md`.
