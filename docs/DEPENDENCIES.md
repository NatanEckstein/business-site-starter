# Dependencies

> **Advanced** · Keeping dependencies up to date. All documents: [docs/README.md](README.md).

How updates arrive, what CI checks, what merges by itself, what to do when an
advisory appears, and the GitHub settings this relies on. Every update is a
pull request that runs the full CI. Routine updates of development tools and of
GitHub's own actions merge themselves once CI passes; everything else waits for
a person.

```bash
npm run deps:audit                         # the CI report: every advisory, dev included
npm audit --omit=dev --audit-level=high    # the CI gate: what the site runs
npm explain <package>                      # why a package is installed, and through what
npm outdated                               # what Dependabot is going to propose
```

## What runs by itself

| | When | What |
|---|---|---|
| Dependabot version updates (`.github/dependabot.yml`) | Weekly, a release at least 7 days old | npm: one pull request with the minor and patch updates of what the site runs (`production`), one with those of development tools (`development`), and one per major version. GitHub Actions: one pull request with every action's minor and patch updates (`github-actions`), one with their majors (`github-actions-major`), SHA pins and version comments together |
| Dependabot security updates | As soon as an advisory has a fixed release | One pull request for the site's fixes (`security-production`), one for development tools' (`security-development`); a fix that needs a major version gets its own. No 7-day wait |
| Dependabot alerts | Continuously | Notices a new advisory even when nobody pushes |
| CI report (`npm run deps:audit`) | Every pull request and push to `main` | Every advisory in the tree as a job summary and warnings: severity, production or development only, which direct dependency brings it in, whether a fix exists within the current ranges. **Never fails** |
| CI gate | Same | `npm audit --omit=dev --audit-level=high`. **Fails** on a high or critical advisory in production dependencies |
| CI merge job (`Merge a routine Dependabot update`) | After both CI jobs pass on a Dependabot pull request | Merges the `development` and `github-actions` groups, then starts CI on `main`. Every other pull request: a note in the job summary saying why it waits for a person |

Development tools (Vitest, ESLint, Tailwind's build) never reach a visitor, so
their advisories are reported, not blocking: an advisory against one of them
often has no fixed release, and a CI that is red for something nobody can fix
gets ignored.

## What merges by itself, and why

Two kinds of update merge themselves, and only after **both** CI jobs have
passed on exactly the commit being merged:

- **`development`**: minor and patch versions of development tools
  (TypeScript, ESLint, Vitest, Playwright, Tailwind's build, type
  definitions).
- **`github-actions`**: minor and patch versions of GitHub's own actions
  (`actions/*`), still pinned to a commit.

A `development` update also waits for a person when its `package-lock.json`
moves anything the site runs — any entry npm does not mark `dev`. A package
can be both: `postcss` is listed as a development tool here and is also the
parser inside `sanitize-html`, and tools share dependencies such as `zod` with
the site. Dependabot's metadata names only what it bumped in `package.json`,
so the lockfile is what decides.

These updates still run code at build time — the TypeScript runner behind
`npm run build`'s preflight and the database workflow, Tailwind's build — with
that environment's secrets present; the 7-day cool-down and CI are what stand
between a hijacked release and that build.

These are the updates where a person reviewing adds the least: none of them
runs in the site's server code (Tailwind's build only produces its CSS, which the
browser journeys and accessibility checks render), every one of them is
exercised by CI (types, lint, unit tests, the build, the browser journeys and
the accessibility checks), and each release is at least 7 days old, so a
hijacked release has time to be noticed and pulled first. Grouping keeps it to
at most one pull request a week per group.

Everything else waits for a person, by design:

| | Why a person |
|---|---|
| `production` (what the site runs) | It reaches visitors and the admin. Skim the changelogs; a passing CI is most of the review |
| Any major version | It may need code changes or a decision |
| Security updates | They skip the 7-day cool-down: the release can be hours old |
| Third-party actions | Not GitHub's own. An action runs with its workflow's token, and in the database workflow next to production secrets |
| A Dependabot branch someone has pushed to | It is no longer only Dependabot's change |

The merge job is the last job of `.github/workflows/ci.yml`. It is the only job
whose token can write, it installs nothing and runs nothing from the pull
request, and the rules it applies (`.github/scripts/dependabot-automerge.ts`,
run with plain Node and tested in `tests/dependabot-automerge.test.ts`) come
from the base branch, so a pull request cannot change the rules it is judged
by. They read what Dependabot
recorded in its commit and check it against what the pull request changes: one
commit, by Dependabot, in the right group, minor or patch only, touching only
`package.json`/`package-lock.json` (npm) or `.github/workflows/` (actions).
Anything unexpected means "wait for a person". A merge made with the job's
token starts no workflow by itself, so the job starts CI on `main` afterwards:
`main` is checked after every merge, as after a person's.

To stop automatic merging, delete the `dependabot-merge` job from
`.github/workflows/ci.yml`; every update then waits for a person again. Nothing
in GitHub's settings needs to change either way.

## Reviewing an update

1. Wait for both CI jobs to pass. Dependabot pull requests run the same CI as
   any other, with a read-only token and no secrets; CI needs none.
2. **`production` group:** skim the changelogs of what changed, then merge.
   A `0.x` package's minor version may break things: read its notes.
3. **A major version:** read its release notes or migration guide; any code
   it needs goes on the same branch. Not ready for it? Add an `ignore` entry
   for that major to `.github/dependabot.yml`, with the reason, and a row
   under "Current exceptions" below with the condition for removing it; then
   close the pull request. (Commenting `@dependabot ignore this major version`
   works too, but leaves no record in the repository.)
4. **GitHub Actions majors:** the new SHA's comment should name a real
   release tag; read the release notes for removed inputs.
5. **Security updates:** check what changed, and merge promptly.
6. `@types/node` majors are ignored on purpose. Raise them by hand, together
   with `engines.node` in `package.json`.

## When an advisory appears

1. **Where is it?** The report's scope column, or `npm explain <package>`.
   In production at high or critical, CI is already failing: fix it first.
2. **Is there a fixed release within the current ranges?** Take Dependabot's
   security pull request, or run `npm audit fix` (without `--force`). Only the
   lockfile changes.
3. **A fixed release exists, but a parent's range excludes it?** Update the
   parent. Only if the parent has no such release yet, add an `overrides` entry
   to `package.json` that sets a minimum version, and list it below with the
   condition for removing it.
4. **No fixed release at all?** There is nothing to install. Check whether
   the vulnerable code is reachable, record the finding below and in
   [SECURITY.md](SECURITY.md) under "Known limits", and **leave the Dependabot
   alert open**. An open alert is what becomes a pull request once the fix is
   published. Dismissing it stops that.

Never run `npm audit fix --force`. It changes majors of direct dependencies,
sometimes downgrading them, and does not always remove the advisory. For
picomatch below, it would downgrade Vitest from 5 to 3.1.4, and picomatch
would stay through Tailwind and ESLint anyway.

## Current exceptions

| | Why | Until |
|---|---|---|
| `ignore`: `typescript` 7 and later | `typescript-eslint` (through `eslint-config-next`) supports `typescript` below 6.1.0, and TypeScript 7, the native compiler, no longer ships the JavaScript compiler API that `tests/admin-setup.test.ts` parses source with: typecheck and `next build` fail on it (checked 2026-11-20). The site is on 6.0, the last release with that API | `typescript-eslint` supports TypeScript 7, and the test parses source another way |
| `ignore`: `eslint` 10 and later | The plugins `eslint-config-next` brings (`eslint-plugin-jsx-a11y` 6.10.2, `eslint-plugin-react` 7.37, `eslint-plugin-import` 2.32) accept ESLint up to 9, so `npm` refuses the install (checked 2026-11-20). npm marks ESLint 9 as no longer supported; it is a development tool and never reaches a visitor | Those three plugins declare ESLint 10 in their peer range |
| `ignore`: `tailwindcss` 4 and later | A migration, not a bump: the configuration moves into CSS (`tailwind.config.ts`, its `motion-ok`/`motion-off` variants and the tests that read it), the PostCSS plugin moves to `@tailwindcss/postcss`, utilities are renamed, and the generated CSS needs Safari 16.4, Chrome 111 or Firefox 128, dropping older phones that Tailwind 3 serves | A decision to move, made on its own: the browser baseline, then the migration with a visual and accessibility review of every template |
| `overrides`: `source-map-js` `^1.2.2` | GHSA-68fv-2mgg-jv7q (high) affects versions below 1.2.2. Next's bundled `postcss` 8.5.23, which the site runs, still accepts `^1.2.1`; the override keeps it at a safe version | `npm explain source-map-js` shows every dependent requiring `^1.2.2` or later |
| `picomatch` ≤ 4.0.7, GHSA-fc5q-39xc-vjpf (high, ReDoS through extglobs) | No fixed release exists yet: 4.0.7 is the latest and is affected (checked 2026-11-18). Development only: through `tailwindcss` (chokidar, micromatch, fast-glob), `vitest` (vite, tinyglobby) and `eslint-config-next` (typescript-eslint, fast-glob). These tools compile only glob patterns written in this repository, and none uses an extglob. Next ships its own copy (`next/dist/compiled/picomatch`, which `npm audit` and Dependabot cannot see) for `images.remotePatterns`. It compiles only the pattern from `config/image-hosts.mjs`, a host and `<path>/**`, with no extglob, so a visitor's image address cannot reach the vulnerable case | Dependabot's security pull request once a fix is published. The 2.x line (through Tailwind 3) needs its own 2.x release, or the move to Tailwind 4 |

## GitHub settings (once per repository)

None of these live in the repository; set them by hand.

1. **Settings → Advanced Security** (or Code security): turn on the
   Dependency graph, Dependabot alerts and Dependabot security updates.
   Version updates need no switch: `.github/dependabot.yml` is enough.
2. **Settings → Rules → Rulesets** (or Branches → branch protection) for
   `main` (where your plan offers it for this repository; without it the
   merge job still merges only after both checks pass, but nothing stops a
   direct push to `main`): require a pull request, and require these status
   checks to pass:
   `Install, scan, types, lint, tests, build` and
   `Browser journeys and accessibility`. Renaming a CI job renames its check,
   so update the rule with it. Leave "require approvals" at 0 and
   "require branches to be up to date" off: either one stops the merge job,
   and the update then simply waits for a person. (The merge job already runs
   only after both checks have passed.)
3. **Settings → General → Pull Requests:** "Allow auto-merge" is not needed
   and can stay off; the merge job merges directly, once CI has passed.
