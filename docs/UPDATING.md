# Taking in fixes from the template

> **Reference** · For a developer (or an AI agent) maintaining a site built from this template. The guides for the owner are in [`docs/guides/`](guides/) (Hebrew).

A site created from this template does not update itself: fixes and
improvements to the engine reach it when someone brings them in. Because a
site's work stays out of the engine's files ([CORE-BOUNDARIES.md](CORE-BOUNDARIES.md)),
this is mostly mechanical. It works the same whether the repository was
created with **Use this template** or cloned:

```bash
git remote add template https://github.com/NatanEckstein/business-site-starter.git   # once
git fetch template
git switch -c engine-update
git log --oneline template/main -20          # what changed in the template
```

Take the engine's own files as they are in the template (files the template
added are added, files it removed are removed):

```bash
git restore --source=template/main --staged --worktree -- src/core src/app/admin src/app/api src/app/og src/app/qa src/app/sitemap.ts src/app/robots.ts src/proxy.ts scripts/db
git restore --source=template/main --staged --worktree --overlay -- tests   # keeps tests your site added
```

Compare the rest and take what applies, by hand — these files may hold your
site's own changes:

```bash
git diff HEAD template/main -- package.json package-lock.json scripts .github docs AGENTS.md .env.example
```

Then `npm ci && npm run verify && npm run build`, read the template's notes
for anything that needs a step (a schema upgrade: the **Database** workflow
before deploying, or the admin's "הכנת מסדי הנתונים" button right after —
[DEPLOY.md, "Schema changes"](DEPLOY.md#schema-changes)), and open a pull
request. If the template's engine changed in a way your site
relied on, the type checker and `npm run verify` say where.

This procedure is checked with git on a simulated site; it depends on the
site having kept its work out of the engine's files.
