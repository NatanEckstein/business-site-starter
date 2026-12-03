# business-site-starter

<div dir="rtl">

**תבנית מוכנה לאתר עסקי מקצועי בעברית: עם ממשק ניהול לבעל העסק, הקמה מונחית בענן, ובנייה עם סוכן AI או בלי.**

**[מתחילים כאן ←](docs/guides/1-infrastructure.md)** · שלושה שלבים, בדפדפן בלבד: [1. תשתית](docs/guides/1-infrastructure.md) ← [2. בניית האתר](docs/guides/2-build.md) ← [3. השקה ומסירה](docs/guides/3-launch.md) · [חיבור סוכן AI](docs/guides/ai-agent.md) · [עוד בעברית ↓](#בעברית)

</div>

**A ready foundation for a professional Hebrew business website — set up in
the cloud step by step, and finished with an AI coding agent or without one.**

You can design the pages and write the content yourself, or have your AI agent
do it. The template handles work a first build can easily miss. Accessibility
tests check colour contrast and keyboard navigation. Built-in SEO keeps the
sitemap up to date as you publish and redirects visitors and search engines
when a page address changes. Security controls restrict who can sign in to
the admin and keep private drafts and enquiries out of the public site's reach.

The owner can manage the site independently in Hebrew, save drafts and
publish when ready. Every enquiry is saved before any email is sent, so none
are ever lost. Deployment checks and a launch checklist guide you through
going live.

**[Get started →](docs/guides/1-infrastructure.md)** (the guides are in Hebrew) · [All documentation](docs/README.md)

| The example site — a deliberately plain starting point you redesign | The owner's admin, in Hebrew |
|---|---|
| ![The template's example site: a Hebrew right-to-left home page](docs/images/site-home.png) | ![The admin dashboard: what needs attention and the launch checklist](docs/images/admin-dashboard.png) |

## Is it for you?

**A good fit if:**

- you are building **one website for one business** — yours or a client's —
  in Hebrew, right to left (a site can also be set to English or Arabic);
- the business owner should be able to change texts, images, services and
  menus, and handle enquiries, **without calling a developer**;
- you will finish it **with an AI coding agent** (Claude Code, Codex, Cursor,
  Copilot and the like — recommended, for a design of the business's own) or
  a developer, **or without any AI**: the ready design, with your own colour
  and logo, filled in from the admin. Either way you open the accounts and
  make the decisions; nothing needs a terminal.

**Not the right tool if** you want a drag-and-drop page builder, an online
shop with payments, bookings or a members' area, or many sites served from
one installation.

## Why not just ask an AI to build the site from scratch?

An AI agent can produce a good-looking site in an afternoon. What it rarely
produces — unless you know to ask for it, and how to check it — is what makes
a site safe to hand to a business and keep running:

| A business site needs… | Without it… | Here |
|---|---|---|
| **An owner who can change things alone** | every new phone number or price is a job for the developer | A Hebrew admin: edit, preview the real page, publish, restore an earlier version, manage images (with descriptions), menus and business details. A guided setup and a launch checklist |
| **Enquiries that are never lost** | a mail-server hiccup silently loses a customer | Every enquiry is stored **before** any e-mail is sent; failed e-mails are retried; an inbox with statuses, notes and export to Excel (CSV); the form works without JavaScript; spam protection without a CAPTCHA |
| **Drafts that stay drafts** | half-written text appears on the live site | Drafts live in a separate database the public site cannot read; publishing is a deliberate step, and every version is kept |
| **Security** | a contact form becomes a spam relay; an admin password leaks | Google sign-in only, for listed addresses; a strict Content-Security-Policy; CSRF and origin checks; rate limits; sanitised content; uploads checked by their bytes; a secret scanner in CI |
| **Accessibility** | customers are shut out, and an accessibility statement makes claims nobody checked | A visitor toolbar, an honest statement page, every colour pair measured for contrast, automated checks of every page template, and a manual review pack. It never claims conformance for you |
| **Search engines and sharing** | missing titles, broken WhatsApp previews, a half-built site in Google | Titles, descriptions, canonical addresses, sitemap, share images drawn in Hebrew, redirects when an address changes — and the site stays hidden from search engines until the launch checklist passes |
| **A way to go live and stay live** | lost uploads, forgotten settings, a database pointed at the wrong place | A deployment check that names every missing setting and how to get it; database setup that refuses the wrong databases; a daily maintenance job; dependency updates; content loaded from code without overwriting the owner's edits |
| **Guard rails for the AI** | each change quietly undoes an earlier safeguard | Instructions every agent reads (`AGENTS.md`), a step-by-step workflow, a clear line between the engine and your site, and about a thousand automated tests plus browser tests on desktop and phone |

What exactly is guaranteed, and what remains your responsibility:
[docs/CAPABILITIES.md](docs/CAPABILITIES.md).

## What is done, and what is yours

**Done — the engine** (`src/core`): the admin, drafts and publishing,
version history, enquiries and their e-mail, media, SEO, the accessibility
toolbar and statement, security, the deployment check, database setup,
scheduled maintenance, content loading, data export, and the tests for all
of it.

**Yours — with your agent** (`src/site`, `src/app/(site)`):

- **The business's facts and words.** The agent interviews you; nothing is
  invented — no testimonials, figures or clients that are not real.
- **The design.** Colours, fonts, layout and every page, in ordinary React,
  TypeScript and Tailwind CSS. No theme to fight.
- **The content model.** Which kinds of content this business has —
  services, projects, a menu, a team, a blog — and their fields. Adding one
  needs no database change.
- **The accounts** at the hosting and service providers, the domain, and
  their costs (below).
- **The decisions**: when to launch, the wording of the privacy policy and
  terms (drafts are provided, not legal advice), an honest accessibility
  statement, and who maintains the site after hand-over.

## What it costs

Trying it on your computer: **nothing**, and no accounts. Going live on the
documented path uses GitHub (free), **Vercel** for hosting — whose free plan
is for non-commercial use only, so a business site needs its paid plan —
Turso for the databases and Cloudflare R2 for images (both with free
allowances that fit a typical business site), Google sign-in (free),
optionally Resend for e-mail (free plan), and a domain (a yearly fee).
Details and links: [Going live → Accounts and costs](docs/DEPLOY.md#accounts-and-what-they-cost).

## Not included

Kept out on purpose, to stay small and safe: analytics or tracking with a
consent banner, online payments, bookings, a site in several languages at
once, webhooks and CRM integrations, API keys, an AI (MCP) connection to the
live site, a static HTML export, and a content importer. Each can be added on
top; [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#where-an-excluded-feature-would-plug-in)
notes where. Hosting other than Vercel works (it is a standard Next.js app)
but is not documented step by step.

## Quick start

In the browser, step by step (Hebrew):
[1. Infrastructure](docs/guides/1-infrastructure.md) →
[2. Building the site](docs/guides/2-build.md) →
[3. Launch and hand-over](docs/guides/3-launch.md) ·
[connecting an AI agent](docs/guides/ai-agent.md).

On your own computer, with Node.js 22.12+ (24 LTS recommended) — see
[Working on your own computer](docs/LOCAL-DEVELOPMENT.md):

```bash
npm ci
npm run setup     # .env.local, two local databases, the example site; prints the admin password
npm run dev       # http://localhost:3000 · admin: http://localhost:3000/admin
```

The deployment in detail, other hosts included: [Going live](docs/DEPLOY.md).

## Where things live

```
src/site/                  your site — this is where you work
  content-types/           the content model: one file per type
  content/                 the site's content in code, loaded with npm run content
  forms.ts                 the forms (fields, labels, messages)
  settings.ts              business settings and their defaults
  routes.ts                pages that are files rather than content
  theme/tokens.ts          colours, fonts, spacing, radius, motion
  sections/, components/   the building blocks of the pages
src/app/(site)/            the public pages (Next.js App Router)
src/core/                  the engine — you should not need to edit it
src/app/admin, src/app/api the admin and the API — part of the engine
AGENTS.md                  instructions for AI agents (CLAUDE.md includes it)
docs/                      the guides and the reference
```

## Commands

| | |
|---|---|
| `npm run setup` | Local setup: `.env.local`, databases, starter and example content |
| `npm run dev` | Development server |
| `npm run verify` | Environment, types, lint, unit and integration tests, `site:check` |
| `npm run site:check` | Content types, forms, settings, routes and colour contrast |
| `npm run content` | Content in code → the databases: `check` (default), `add`, `update`, `replace`, `undo` |
| `npm run test:e2e` | Browser tests (Playwright) against a running build |
| `npm run test:a11y` | The accessibility checks alone; report in `a11y-report/` |
| `npm run a11y:review` | A manual accessibility review pack (`a11y-review/index.html`) |
| `npm run build` | The deployment check (`env:check:deploy`), then `next build` |
| `npm run bootstrap` | Bring both databases to the current schema (`-- --check` to only report) |
| `npm run db:seed` | Starter content, once per database (`-- --demo` adds the example site) |
| `npm run env:check` | What the environment has and lacks |
| `npm run hash:password` | A password hash for local and preview sign-in |
| `npm run check:secrets` | Fail if a secret was committed |
| `npm run deps:audit` | Report every known advisory in the dependencies (never fails) |
| `npm run db:pins` | Checksums to pin after adding a schema upgrade (engine work) |

## Quality

TypeScript strict, ESLint (with accessibility rules), a locked dependency
tree, unit and integration tests against real SQLite, browser tests on a
desktop and a phone with axe-core, and a secret scanner. GitHub Actions runs
all of it on every pull request, with read-only permissions and actions
pinned to commits; none of it needs production secrets. Dependabot proposes
updates; only routine updates of development tools merge themselves, after
every check passes. See [docs/TESTING.md](docs/TESTING.md) and
[docs/DEPENDENCIES.md](docs/DEPENDENCIES.md).

## בעברית

<div dir="rtl">

**מה זה?** תבנית לאתר עסקי אחד בעברית (מימין לשמאל). מקימים אותה בענן צעד אחר צעד, ומשלימים אותה לאתר של עסק מסוים באחת משתי דרכים:
- **עם סוכן AI** (כמו Claude Code, ‏Codex או Cursor) או מפתח, שמעצבים את העמודים וכותבים את התוכן.
- **בלי AI בכלל:** ממלאים את העיצוב המוכן מממשק הניהול.

כל השאר כבר מוכן.

**למי זה מתאים?** למי שבונה אתר לעסק שלו או ללקוח, ורוצה שבעל העסק יוכל לעדכן טקסטים, תמונות, שירותים ותפריטים ולטפל בפניות בעצמו, בלי לפנות למפתח על כל שינוי. לא צריך לדעת לתכנת ולא צריך מחשב של מפתח: ההקמה נעשית בדפדפן.

זה לא בונה עמודים בגרירה, לא חנות מקוונת ולא מערכת הזמנות.

**למה לא פשוט לבקש מ-AI לבנות אתר מאפס?** כשמתחילים מהתבנית, אפשר להקדיש את העבודה עם הסוכן לעיצוב ולתוכן של העסק. התשתית שצריך לבנות ולבדוק בכל אתר עסקי כבר מוכנה.

- **אבטחה ופרטיות.** הכניסה לניהול באתר החי מוגבלת לחשבונות Google שאושרו מראש. הטפסים מסננים ספאם, ופעולות ניהול מוגנות מפני בקשות מזויפות.
- **קידום אורגני (SEO) ושיתוף.** מפת האתר מתעדכנת עם כל פרסום, ושינוי כתובת של עמוד יוצר הפניה אוטומטית מהכתובת הישנה. לשיתוף בוואטסאפ נוצרת תמונת תצוגה מקדימה.
- **נגישות.** בדיקות אוטומטיות בוחנות בין היתר ניגודיות צבעים וניווט במקלדת. ערכת בדיקה ידנית משלימה אותן, והצהרת הנגישות משקפת את מה שנבדק בפועל.
- **כל פנייה נשמרת.** הפנייה מגיעה לתיבת הפניות באתר לפני שליחת המייל. אם השליחה נכשלת, המערכת מנסה שוב והפנייה כבר זמינה לבעל העסק.
- **ניהול עצמאי.** בעל העסק יכול לעדכן בעצמו תוכן, תמונות ותפריטים בממשק ניהול בעברית.
- **טיוטות ופרסום.** בעל העסק יכול לבדוק איך השינוי ייראה בעמוד. הטיוטה נשארת פרטית עד שהוא בוחר לפרסם אותה.
- **השקה ותחזוקה.** לפני העלייה לאוויר, בדיקת הפריסה מצביעה על הגדרות חסרות ורשימת ההשקה מרכזת את מה שנותר לעשות. לאחר ההשקה, משימות תחזוקה רצות מדי יום.

כאלף בדיקות אוטומטיות מוודאות שהיכולות האלה ממשיכות לעבוד גם כשהסוכן משנה את האתר.

**מה נשאר לכם?** העובדות והמילים של העסק (הסוכן שואל, לא ממציא), העיצוב,
סוגי התוכן שמתאימים לעסק, פתיחת חשבונות אצל ספקי האירוח והשירותים, הדומיין,
וההחלטות: מתי להשיק, נוסח מדיניות הפרטיות ותנאי השימוש (יש טיוטות, הן לא ייעוץ
משפטי), והצהרת נגישות כנה.

**כמה זה עולה?** לאתר חי: GitHub (חינם),
אירוח ב-Vercel – בזמן הבנייה מספיקה התוכנית החינמית, אבל היא מיועדת לשימוש
לא מסחרי בלבד, ולכן לפני ההשקה אתר עסקי עובר לתוכנית בתשלום – מסדי נתונים ב-Turso ואחסון תמונות ב-Cloudflare R2
(לשניהם מכסה חינמית שמספיקה לאתר עסקי טיפוסי), התחברות עם Google (חינם), שליחת
מיילים ב-Resend (אופציונלי, יש תוכנית חינמית) ודומיין (תשלום שנתי).

**איך מתחילים?** שלושה מדריכים בעברית, לפי הסדר. כל צעד בהם מסביר בקצרה למה הוא נחוץ, מה עושים (עם קישור ישיר) ואיך יודעים שזה עבד:

1. [התשתית בענן](docs/guides/1-infrastructure.md): העותק שלכם, החשבונות, ואתר חי ומוסתר עם ממשק ניהול. בערך שעה.
2. [בניית האתר](docs/guides/2-build.md): מה נקבע בקוד ומה מנוהל בממשק. בונים עם סוכן AI ([איך מחברים סוכן](docs/guides/ai-agent.md)) או בלי.
3. [השקה ומסירה](docs/guides/3-launch.md): בדיקות, דומיין, השקה, מסירה לבעל העסק ותפעול שוטף.

</div>

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 3 ·
Drizzle ORM · libSQL/Turso (SQLite locally) · Zod · S3-compatible storage ·
Node `crypto` only.

## Security

Please report a suspected vulnerability privately (GitHub → **Security** →
**Report a vulnerability**), not in a public issue. The threat model and the
controls: [docs/SECURITY.md](docs/SECURITY.md).

## License

[MIT](LICENSE), except the bundled fonts. Heebo 3.100, Assistant 3.000 and
Vazirmatn 33.003 are under the SIL Open Font License 1.1: their full upstream
licences, with the copyright notices, are `public/fonts/OFL-Heebo.txt`,
`public/fonts/OFL-Assistant.txt` and `public/fonts/OFL-Vazirmatn.txt`, and
`public/fonts/LICENSE.txt` says which file is which release.
