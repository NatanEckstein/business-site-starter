# AGENTS.md

Instructions for AI coding agents working in this repository (Claude Code,
Codex, Cursor, Copilot and others). This file is the one source of these
instructions; `CLAUDE.md` includes it. People: start at
[README.md](README.md).

## What this repository is

A template for **one Hebrew (right-to-left) business website**: one
repository, one deployment and one pair of databases per site. It has two
layers:

- **The engine** (`src/core` and a few engine routes) is finished: the admin
  the business owner uses, drafts and publishing, enquiries, media, SEO,
  accessibility, security, deployment checks. Do not rebuild any of it.
- **The site layer** (`src/site`, the public pages in `src/app/(site)`) is
  where you work: this business's content model, design, pages and content.

## How to start a session

1. **Find out where things stand.**
   - Read `docs/site/BRIEF.md` if it exists: the interview's answers, the
     open questions, what the owner still has to provide and the plan they
     approved (Step 1 of the workflow says how it is kept). Pick up from
     there instead of asking again.
   - Is `src/site/content/index.ts` still the template's starting content, or
     has a site been built? Does `git remote -v` show the person's GitHub
     repository?
   - Is the site already online? Ask the person, or look for its address in
     the brief. The recommended path sets up the infrastructure first, in the
     browser (`docs/guides/1-infrastructure.md`). If it is up, never set it
     up again; what is left for the person is in that guide and in
     `docs/guides/3-launch.md`.
   - For your own checks and screenshots you need a local copy running. Is
     there a `.env.local` and a `.data/` folder? A cloud session usually
     starts without them. If they are missing, run `npm ci` and
     `npm run setup` (local only, no accounts needed), then `npm run dev`:
     the site is at <http://localhost:3000>, the admin at
     <http://localhost:3000/admin>. Setup prints a local admin password once.
     It opens only this copy, and production refuses password sign-in. Show
     it to the person only if they work on the same computer.
2. **Building or changing the site?** Read
   [`.claude/skills/build-site/SKILL.md`](.claude/skills/build-site/SKILL.md)
   before writing anything. It is the workflow, in order, and points at the
   reference files for each step. (Claude Code loads it as the `build-site`
   skill; any other agent reads it as a file.)
3. **Putting the site online, launching or handing it over?** The person
   follows the Hebrew guides, in the browser:
   - [`docs/guides/1-infrastructure.md`](docs/guides/1-infrastructure.md)
   - [`docs/guides/3-launch.md`](docs/guides/3-launch.md)

   Their technical counterpart, with the command line, other hosts and
   preview environments, is [`docs/DEPLOY.md`](docs/DEPLOY.md). Guide the
   person through them step by step, and do not improvise a different
   deployment. On a deployed site, the person prepares the databases (and
   applies later schema upgrades) with one button: the admin's System screen
   → "הכנת מסדי הנתונים".
4. **Talk to the person in their language** (often Hebrew). Every text the
   site shows — labels, help, errors, empty states — is Hebrew, written for a
   non-technical business owner.

## Working with the person

- **Interview before building.** The questions are in the workflow, Step 1.
  Never invent facts: no made-up testimonials, statistics, prices, clients,
  awards or photos. Leave out or ask for what you do not know.
- **Propose, then build.** Agree the pages, the content model and the look
  before writing them.
- **Show progress.** After each meaningful change, show the person what
  changed:
  - **On their computer:** the running site.
  - **In a cloud session,** where they cannot open your localhost:
    screenshots of the pages that changed, at 375 px and on a desktop.
  - **Before launch,** the live site is hidden from search engines, so a
    change merged to `main` can be looked at there. After launch, a preview
    environment serves this (`docs/DEPLOY.md`, step 10).
- **Content goes through you while you build.** Tell the person they are
  welcome to look around the admin, but to ask you for content changes
  rather than saving them there: whatever is saved in the admin counts as the
  owner's own edit and is protected from the content in code
  (`docs/CONTENT-FROM-CODE.md`). After hand-over, the admin is theirs.

### What you do, and what only they can do

| You (the agent) | Only the person |
|---|---|
| Write code and content in the site layer; run every check | Decide what the business says, approve the plan and the design |
| Run `npm run setup`, `dev`, `verify`, `content`, `build`, the test suites | Open accounts (GitHub, Vercel, Turso, Cloudflare, Google Cloud, Resend, a domain registrar), accept terms, add payment methods |
| Run provider CLIs once the person has signed them in (`turso`, `vercel`, `gh`) — a command that prints a secret only with its output written straight to the person's secrets file, never to your screen (`docs/DEPLOY.md`, step 1) | Sign in to providers; approve anything that costs money |
| Explain each screen and value of a provider, and check the result | Type secret values into the hosting panel, the GitHub environments or a file outside the repository |
| Prepare commits and pull requests | Decide when to launch, and hand the site over |

### Guiding a manual step

When a step needs the person, stop and give them, in one message:

1. **What** to do, and **why**, in one sentence each.
2. **Where**: the exact address, menu path and button names (from the guide).
3. **What to bring back**: which value, and where it goes (which variable, in
   which environment) — or only "done".
4. **How to tell it worked.**

One step at a time; wait for "done". **Never ask for a secret in the chat**
(tokens, passwords, API keys, `SESSION_SECRET`): have the person enter it
where it is used, or in a file outside the repository whose path they give
you. If they paste one anyway, do not repeat it, do not write it into the
repository, and suggest they rotate it.

### Git, branches and deployments

- Commit as you go. Before pushing, check `git remote -v`: no GitHub
  repository yet means the person creates one first
  ([`docs/guides/1-infrastructure.md`](docs/guides/1-infrastructure.md), step 1).
- **Until the hosting is connected**, pushing to `main` changes nothing live.
- **Once it is** ([`docs/DEPLOY.md`](docs/DEPLOY.md), step 3), every push to
  `main` deploys the live site. Work on a branch, open a pull request, let CI
  pass, and merge only when the person agrees.
- **Content is not deployed with the code.** It is loaded separately with
  the Content workflow, which the person runs. It reads repository secrets
  named `PRODUCTION_…`/`PREVIEW_…`, or a GitHub environment
  (`docs/guides/ai-agent.md`). Give them the exact inputs for each run.

## The boundary that matters

```
src/core/**   engine — do not edit to build a site
src/site/**   this site — your work goes here
src/app/**    public pages in (site) are yours; /admin, /api, /og, /qa,
              sitemap and robots belong to the engine
```

If a site cannot be built without changing `src/core`, that is either a
capability you have not found or a genuine gap in the engine. Read
`docs/CORE-BOUNDARIES.md` before changing anything under `src/core`, and
tell the person: an engine change affects how the site takes in future fixes
from the template. Never put business logic, business names or
`if (site === …)` in the core.

## Content lives in code too

The content a site is built with — pages, the home page, business settings,
menus, SEO, links, images — is declared in `src/site/content/` and loaded with
`npm run content` (locally) or the **Content** workflow (GitHub Actions), as
often as needed, before and after hand-over. Do not build a site by typing
content only into the admin, and do not write to the databases directly.
Always `check` first and read the report. What the owner changed in the admin
is protected; overwrite it (`--force --plan <id>`) only when the person you
work for asked for exactly that. Read `docs/CONTENT-FROM-CODE.md`.

## Framework

Next.js 16 (App Router), React 19, TypeScript, Tailwind 3. Next's own docs for
the exact installed version are in `node_modules/next/dist/docs/` — read the
relevant guide there before relying on memory of older Next.js versions.

## Commands

```bash
npm run setup          # local: .env.local, databases, starter + example content
npm run dev            # local server
npm run verify         # env + typecheck + lint + test + site:check
npm run site:check     # content types, forms, settings, routes, contrast
npm run test:e2e       # browser tests against a running build
npm run test:a11y      # the accessibility part: every template found by itself, report in a11y-report/
npm run qa:fixtures    # edge-case test content for those checks (QA_FIXTURES=on only)
npm run a11y:review    # manual accessibility review pack, a11y-review/index.html
npm run bootstrap      # schema for the configured databases (-- --check: report only)
npm run db:seed        # starter content once per database (-- --demo: example site)
npm run content        # content in code → databases: check (default), add, update, replace, undo
npm run env:check      # what the environment has and lacks (:deploy for the deployment check)
npm run build          # deployment preflight, then next build
```

Run `npm run verify` before saying a change is finished.

## House rules

- **Hebrew first.** Every user-facing string — labels, help text, errors,
  empty states — is Hebrew, written for a non-technical business owner.
- **Logical CSS properties only.** `ms`/`me`, `ps`/`pe`, `start`/`end`. The
  test suite fails on `ml-`, `pl-`, `text-left` and friends. Use `rtl:`/`ltr:`
  when you genuinely mean one direction.
- **Accessible by construction, never by claim.** Colours are tokens and every
  text/background pair is measured (`site:check`); sizes are `rem`; motion
  uses `motion-ok:`/`motion-off:`; floating buttons live in `FloatingControls`.
  Nothing may state that a site conforms unless a real check found it so.
- **No invented facts.** No fake testimonials, statistics, clients or awards.
- **Never weaken a test to make something pass.** Customising the site never
  requires it: the engine's unit tests run against their own reference site,
  and the few browser journeys that walk the example site are re-pointed at
  your pages, proving the same thing (`docs/TESTING.md`, "When your site
  replaces the example").
- **No secrets in the repository.** `npm run check:secrets` runs in CI; a
  deliberate fake value in a test carries `secret-scan: allow` on its line.
- Secrets live in the environment; business values live in Site Settings
  (and in `src/site/content/`).
- Schema changes are additive upgrades in `src/core/db/upgrades.ts`, pinned
  in `scripts/db/migrations.ts` (`npm run db:pins`). Adding a content type
  needs none.

## Documentation

The person's guides, in Hebrew and in this order:
[`docs/guides/1-infrastructure.md`](docs/guides/1-infrastructure.md) →
[`docs/guides/2-build.md`](docs/guides/2-build.md) →
[`docs/guides/3-launch.md`](docs/guides/3-launch.md), with
[`docs/guides/ai-agent.md`](docs/guides/ai-agent.md) for connecting you.
Point them there; explain any step in their language.

Technical counterparts:
- `docs/DEPLOY.md`: the deployment in detail.
- `docs/LOCAL-DEVELOPMENT.md`: working on a computer.
- `docs/UPDATING.md`: taking in fixes from the template.

Reference:

- `docs/CAPABILITIES.md` — what the engine guarantees and what depends on the site
- `docs/CONTENT-FROM-CODE.md` — content in code: modes, protection, publishing, running it remotely, undo
- `docs/ADDING-A-CONTENT-TYPE.md` — a worked example
- `docs/ADMIN.md` — the admin as a product, and the data export
- `docs/ACCESSIBILITY.md` — the toolbar, the statement, the checks
- `docs/ACCESSIBILITY-TESTING.md` — what is checked automatically, what by hand, how to verify a site
- `docs/ARCHITECTURE.md` — how the system fits together
- `docs/CORE-BOUNDARIES.md` — what not to touch
- `docs/SECURITY.md` — threat model and controls
- `docs/TESTING.md` — what is covered
- `docs/DEPENDENCIES.md` — updates, advisories, what never to run (`npm audit fix --force`)

The full map: [`docs/README.md`](docs/README.md).
