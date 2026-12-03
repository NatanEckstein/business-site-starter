# Content from code

> **Reference** · For whoever writes and loads the site's content — a developer or an AI agent. New here? Start with the [guides](README.md).

A site's content — pages, single pages such as the home page, business
settings, menus, SEO, links between entries, images — can be written in code
(`src/site/content/`) and loaded into the databases with `npm run content` or
the **Content** workflow in GitHub Actions. Not once: as often as needed, for
the whole life of the site — while an AI agent builds it from the repository,
after the first deployment, and after hand-over.

What the owner does in the admin is protected **entry by entry**: an entry or
a settings group they changed is never overwritten by accident, an entry they
deleted is never brought back by itself, and an entry they created is never
removed by itself. A deliberate overwrite is always possible, in any
environment, with an explicit flag and the plan a check showed — and can be
undone.

```
src/site/content/index.ts   this site's content (the declaration)
src/site/content/demo.ts    the template's example site (only with --demo)
src/site/content/media/     files the declaration refers to
src/core/content/sync/      the loader (engine): plan, apply, undo, report
scripts/content.ts          npm run content
.github/workflows/content.yml   the same, run from GitHub with the environment's secrets
```

## The declaration

```ts
// src/site/content/index.ts
import { defineContent, mediaFile, ref } from '@core/content/sync/declare';

export const siteContent = defineContent({
  settings: {
    business: { name: 'בית התריס', tagline: 'שיקום ובניית תריסי עץ בירושלים' },
    contact: { phone: '+97220001847', email: 'office@example.co.il' },
    navigation: { header: [{ label: 'שירותים', href: '/services' }], footer: [], ctaLabel: 'יצירת קשר', ctaHref: '/contact' },
    seo: { defaultTitle: 'בית התריס · תריסי עץ בירושלים' },
  },
  entries: {
    home: { title: 'דף הבית', data: { heroTitle: '…', heroImage: mediaFile('home/hero.webp', { alt: 'תריס ירוק משוחזר על בית אבן' }) } },
    service: [
      { slug: 'restoration', title: 'שיקום תריסים', data: { summary: '…', body: '…' }, seo: { description: '…' } },
    ],
    post: [
      { slug: 'first', title: '…', data: { excerpt: '…', body: '…', relatedService: ref('service', 'restoration') } },
    ],
    page: [
      { slug: 'privacy', title: 'מדיניות פרטיות', status: 'draft', data: { body: '…' } },
    ],
  },
});
```

- **`entries`** — by content type. A collection is a list, each entry with
  its `slug`; a singleton (`home`, `contact`) is one object. An entry's
  `data` is its whole content: a field not given takes the field's default.
  Optional: `seo`, `featured`, `sortOrder` (written only when given), `status`
  (`published`, the default, or `draft`), `renamedFrom` (a former slug: the
  entry is renamed, with a redirect, instead of duplicated).
- **A type listed under `entries` is managed by code**: `replace` may remove
  its entries that are not declared (an empty list means "none"). A type not
  listed is never touched — leave out the blog if the owner writes it.
- **`settings`** — by settings group (`src/site/settings.ts`). Only the fields
  given are managed; the rest of the group is left as it is.
- **`ref(type, slug)`** — a link to another entry (a `relation` field). The
  target may be declared anywhere in the file; it is written first. A link to
  an entry that exists nowhere is reported as a problem.
- **`mediaFile(path, { alt, decorative, caption, folder })`** — a file under
  `src/site/content/media/`, for a `media` or `gallery` field, `seo.ogImageId`
  or a settings media field. It is uploaded to the media library once and
  found again by name, folder and size; an image needs `alt` text or
  `decorative: true`. An existing library id (`med_…`) can be used as is.
  Where the environment has no file storage that reaches the site (no
  `S3_*`; see below), the file **waits**: it is not uploaded, each field that
  uses it is left as it is (on an entry not written yet, empty), the rest of
  the content is written, and the report lists the file. Once storage is
  configured, `update` uploads it and fills those fields.

Everything is validated exactly as a save in the admin validates it, plus
what only a declaration can get wrong: an unknown type, group or field name
(a typo), a slug declared twice, a singleton written as a list. A declaration
with such a problem writes nothing.

## Modes

| Mode | What it does |
|---|---|
| `check` (default) | Reads both databases, compares, and reports what `add`, `update` and `replace` would do, and what is protected. Writes nothing. Prints a **plan id**. |
| `add` | Creates what is missing. Never changes an entry or settings group that exists. |
| `update` | `add`, plus updates what differs from the code and is not protected. |
| `replace` | `update`, plus removes entries of the managed types that the code no longer declares and that are not protected — within the scope. |
| `--force` | With any mode: also overwrite, remove or recreate what is protected. Outside development it requires `--plan <id>` from a check. |
| `undo <run-id\|last>` | Puts back what one run changed. |
| `runs` | The last runs in this environment. |

`--only` narrows any mode (comma separated): a type (`service`), one entry
(`service/plumbing`, a singleton by its type: `home`), `entries`, `settings`,
or one group (`settings.navigation`). No per-entry confirmation is asked: a
mode with a scope is the confirmation.

## What is protected, and how it is known

| The entry or group… | `add` / `update` / `replace` | with `--force` |
|---|---|---|
| created by code, never changed in the admin | updated freely; removed by `replace` when dropped from code | — |
| created by code, then changed in the admin | **protected**: not updated, not removed | overwritten / removed |
| created in the admin | **protected** | overwritten / removed (`replace`) |
| deleted in the admin | **not recreated** | recreated, under the same id |
| taken off the site (unpublished) in the admin | content may be updated, but it is **not published again** | published |
| removed earlier by code, then declared again | recreated | — |
| settings group saved in the admin | **protected** (only its declared fields would change) | overwritten |

The answer comes from records the engine already keeps — no new column, no
second history (`src/core/content/sync/ownership.ts`):

- `created_by` on the entry, and the **version history**: every save keeps the
  state it replaced with `edited_by`. The owner of an entry's content is
  whoever made the last change to it. A save that changed nothing does not
  count; a save that brings back earlier content (a version restored in the
  admin, a run undone) gives it back to whoever wrote that content.
- **Not `updated_by`**: publishing, unpublishing and reordering set it without
  changing a word, so the owner merely publishing a page would look like an
  edit.
- **Not the audit log**: the scheduled maintenance deletes it after two years.
  Versions are never deleted by maintenance; a test runs maintenance and
  checks the protection still holds. Any future retention rule for
  `entry_versions` would have to keep this in mind.
- Deletions keep a snapshot naming who deleted. Once someone deleted an entry
  in the admin, it stays "deleted in the admin" — also after a forced
  recreation that was then undone.
- Settings have no history: a group's `updated_by` says who saved it last.
- The loader writes as **`seed`** (actor type `system`), so its writes are
  recognisable in the history, the audit log and `updated_by`. Content written
  by the **`system`** actor — the starter seed before this mechanism, the
  empty single page the engine creates when the admin first opens it, the test
  fixtures — counts as the code's, so sites created before this change need
  nothing. The admin's version history shows these as "תוכן מהקוד" and
  "המערכת".
- After a deliberate overwrite (`--force`), the entry is the code's again
  until the next change in the admin.

Known limits, on purpose: reordering a list in the admin is not a save, so an
explicit `sortOrder` in code wins over it (leave `sortOrder` out to let the
owner order); a row removed outside the engine (raw SQL) leaves no trace, so
the loader sees it as missing.

## Publishing

`--publish auto|publish|draft`:

- **publish** — each written entry is published as its declaration says
  (`status: 'draft'` stays a draft; nothing is ever unpublished by a load).
  An entry whose content already matches but is not on the site is published.
- **draft** — nothing visitors see changes: entries are saved with
  unpublished changes, new entries are drafts, and what would change the site
  immediately waits — settings (which have no drafts), removals of published
  entries, and a new address for a published page. Publish in the admin, or
  run again with `publish`.
- **auto** (default) — `publish` in development and preview; in production,
  `publish` until the site is launched (`seo.noindexSite` still on) and `draft`
  after it.

## Safety

- **Never on deploy.** A deployment does not load content; only someone
  running `npm run content` or the workflow does. `npm run db:seed` (the first
  deployment's starter content) runs each layer once in the life of a
  database, in `add` mode.
- **The right databases.** Before anything is read, the run checks the
  stamps `npm run bootstrap` wrote (`scripts/db/preflight.ts`): environment,
  role and pair. Preview secrets that point at production, or swapped URLs,
  stop it. Databases must be at the current schema.
- **Production needs a word.** Any write to production needs
  `--confirm production` (workflow: `confirm=production`).
- **One run at a time.** A lock row in the admin database
  (`__content_lock`); a run that died releases it after 15 minutes. The
  workflow also queues per environment, together with the Database workflow.
- **Nothing changed since the check.** `--plan <id>` makes the run stop if
  anything in its scope — in the databases or in the code — changed since the
  check that printed the id. `--force` outside development requires it.
- **Nothing saved in the meantime.** Every write carries the version the plan
  saw, inside the same statement (`updateEntry`, `deleteEntry`): a save that
  lands between plan and write is reported as a conflict, never overwritten.
- **Only content.** The loader writes entries, settings groups and media
  library files, through the content engine (`createEntry`, `updateEntry`,
  `publishEntry`, `deleteEntry`, `saveSettingsGroup`, `uploadMedia`), with the
  same validation, sanitising, relations, redirects, versions and audit as an
  edit in the admin. It never touches enquiries, users, sessions, security
  records or activity data.

## Restoring

- **`undo <run-id>`** (or `last`) puts back what one run changed, newest first:
  entries to their version before the run (as a new save, so the run's
  version stays in the history), removed entries back under their id, created
  entries removed, settings groups to their earlier values, and the site as it
  was — what the run published comes off, what was live goes back on.
  Anything changed again since the run is left alone and reported, unless
  `--force`. Protection comes back with the content: the owner's restored text
  is protected again. Uploaded files stay in the library.
- **In the admin**, any entry's history restores an earlier version — also one
  a forced load overwrote.
- What `undo` needs is kept in `__content_runs` (the last 20 runs): which entry
  moved from which version to which, settings groups as they were before,
  what was removed. Every run prints its run id; `npm run content -- runs`
  lists them.

## Running it

### Locally

```bash
npm run content                                  # check, against .env.local's databases
npm run content -- update
npm run content -- replace --only service
npm run content -- update --force --plan 3f9a1c2b7d01
```

### From GitHub (no clone, no secrets to copy)

Actions → **Content** → Run workflow:

| Field | |
|---|---|
| Use workflow from | the branch whose code to load. Production: `main` only. Preview: usually `preview` (the branch the preview site runs); another branch is allowed, with a notice. |
| `environment` | `preview` or `production` |
| `action` | `check`, `add`, `update`, `replace`, `undo` |
| `force` | bypass protection (needs `id`) |
| `only` | scope; empty for everything in code |
| `publish` | `auto`, `publish`, `draft` |
| `id` | the plan id from a check (required with `force`), or the run id for `undo` |
| `confirm` | `production` for any write to production |

The report is the run's summary page and a JSON artifact
(`content-report-…`). Running it again without a code change is fine: it
compares again.

The workflow reads the database secrets from one of two places, the same
values the site and the Database workflow use:

- **repository secrets** named for the environment — `PRODUCTION_CONTENT_DB_URL`,
  `PRODUCTION_CONTENT_DB_WRITE_TOKEN`, `PRODUCTION_ADMIN_DB_URL`,
  `PRODUCTION_ADMIN_DB_AUTH_TOKEN` (and `PREVIEW_…` for the preview): every
  GitHub plan, private repositories included; any workflow from any branch
  can read them;
- the **GitHub environment** of the same name (`production`, `preview`)
  with the names unprefixed: public repositories, or GitHub Pro / Team;
  readable only from the branches the environment allows.

Only if the content has files to upload: the six `S3_*` values, the same way
(`PRODUCTION_S3_ENDPOINT`, … or unprefixed in the environment). Its first job
says which it used. You create them once, by hand:
[`docs/DEPLOY.md`, step 8](DEPLOY.md#8-github-secrets-for-the-content-and-database-workflows),
which compares the two. Running `npm run content` from your computer with the
secrets file works just as well.
Without the `S3_*` values, files wait (above): local file storage counts
only where the site is served from the same machine — in development, or
when both databases are files on that machine (the browser tests in CI). A
file stored on a runner would never reach a hosted site.

### From an AI agent working on the repository

1. Write or change the content in `src/site/content/`; `npm run content`
   (check) locally against a development database, then `npm run verify`.
2. Commit and push. Run the Content workflow with `check` for the target
   environment and read its summary.
3. Run it with `update` (or `replace` when something was removed from code).
4. Protected items are listed, not overwritten. Overwrite them only when the
   person you work for asked for it, for those items: `force` with the plan id
   of the check they saw, the narrowest `only` that covers them.
5. Report the run id; `undo` with it if something went wrong.

## The first deployment

`npm run db:seed` loads `siteContent` (and with `--demo`, `demoContent` on top)
in `add` mode, publishing as declared. Run it once after `npm run bootstrap`,
before or right after the first deployment ([`docs/DEPLOY.md`, step 6](DEPLOY.md#6-prepare-the-databases)) —
or press **הכנת מסדי הנתונים** in the deployed site's admin (System screen),
which does both with the site's own connections.
A marker in the admin database (`__seed`) records each layer, so the seed
never runs twice on one database; from then on, `npm run content` is the way
to load changes.

## Automating site creation

Everything above works by hand from this repository. If you script the
creation of sites from this template, these are the stable interfaces to
rely on, and nothing else is needed:

- `npm run bootstrap`, then `npm run db:seed` (with `--demo` for a
  demonstration site), with the environment's database variables — in that
  order, once per pair of databases.
- GitHub environments named `production` and `preview` in the site's
  repository, holding `CONTENT_DB_URL`, `CONTENT_DB_WRITE_TOKEN`,
  `ADMIN_DB_URL`, `ADMIN_DB_AUTH_TOKEN` and, for files in the content, the
  `S3_*` values (an access key limited to that environment's bucket). The
  `production` environment restricted to the `main` branch; `preview` to the
  `preview` branch, or to all branches if content may come from feature
  branches. Or the same values as repository secrets prefixed `PRODUCTION_`
  and `PREVIEW_`, where the plan has no environments for the repository.
- The hosting variables listed in `.env.example`; `npm run env:check:deploy`
  tells whether a set is complete.

## Outside the scope

Redirects (no record says who created or deleted one; renames create theirs
automatically), media library descriptions after the first upload (the
owner's to edit), enquiries, users, permissions, security and activity data.
