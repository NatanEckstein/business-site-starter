# Documentation

## The guides — from nothing to a live site (Hebrew)

Three stages, in order, in the browser only. Each step says why it is
needed, what to do (with a direct link), and how to tell it worked.

| | | For |
|---|---|---|
| 1 | [התשתית בענן](guides/1-infrastructure.md) | Your own copy, the accounts and what they cost, the databases, storage, Google sign-in, hosting — a live, hidden site with its admin |
| 2 | [בניית האתר](guides/2-build.md) | What is fixed in code and what is managed in the admin; building with an AI agent (recommended) or with the ready design, without AI |
| 3 | [השקה ומסירה](guides/3-launch.md) | Checks, e-mail, the domain, the launch, handing the site to the owner, and what keeps it healthy |
| | [חיבור סוכן AI](guides/ai-agent.md) | Connecting Claude Code, Codex, Copilot or Cursor to the repository, the opening request, seeing progress, loading the content into the live site |

The guides are for people. Everything below is reference, in English: open it
when a guide or your AI agent points you there.

## Working with an AI agent

Its instructions are in [`AGENTS.md`](../AGENTS.md) (Claude Code reads them
through [`CLAUDE.md`](../CLAUDE.md)), and its step-by-step workflow for
building the site is
[`.claude/skills/build-site/SKILL.md`](../.claude/skills/build-site/SKILL.md),
which a developer can follow too.

## Going live, and after — reference

| | |
|---|---|
| [DEPLOY.md](DEPLOY.md) | The deployment in detail: every setting, the command line, preview environments, schema changes, other hosts |
| [LOCAL-DEVELOPMENT.md](LOCAL-DEVELOPMENT.md) | Running the site and an agent on your own computer (or any development environment with Node.js) |
| [UPDATING.md](UPDATING.md) | Taking in fixes and improvements from the template |

## Building the site — reference

| | |
|---|---|
| [CAPABILITIES.md](CAPABILITIES.md) | What the engine guarantees, what depends on your site, and which check covers each |
| [CONTENT-FROM-CODE.md](CONTENT-FROM-CODE.md) | Writing the site's content in code and loading it, for the life of the site; what stays protected; undo |
| [ADDING-A-CONTENT-TYPE.md](ADDING-A-CONTENT-TYPE.md) | A worked example of a new kind of content |
| [ADMIN.md](ADMIN.md) | The admin the owner uses, screen by screen, and the data export |
| [ACCESSIBILITY.md](ACCESSIBILITY.md) | The visitor's accessibility toolbar and the accessibility statement |
| [ACCESSIBILITY-TESTING.md](ACCESSIBILITY-TESTING.md) | What is checked automatically, what a person checks, and how to verify a site |
| Skill references | [content types](../.claude/skills/build-site/references/content-types.md) · [copywriting](../.claude/skills/build-site/references/copywriting.md) · [Hebrew and RTL](../.claude/skills/build-site/references/hebrew-rtl.md) · [SEO](../.claude/skills/build-site/references/seo.md) · [accessibility](../.claude/skills/build-site/references/accessibility.md) |

## The engine — advanced

For developers who change the engine itself, review its security, or
maintain the template. Not needed to build a site.

| | |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the pieces fit: the two databases, publishing, preview, enquiries, maintenance, extension points |
| [CORE-BOUNDARIES.md](CORE-BOUNDARIES.md) | The line between the engine and a site, and the decisions the engine makes for every site |
| [SECURITY.md](SECURITY.md) | Threat model, controls, known limits, cutting off access, reporting a vulnerability |
| [TESTING.md](TESTING.md) | What the tests cover and how CI runs them |
| [DEPENDENCIES.md](DEPENDENCIES.md) | How updates arrive, what merges by itself, advisories, the GitHub settings they need |

## Keeping these documents useful

- One topic, one home. A guide links to the reference instead of repeating
  it; a reference document does not repeat a guide's steps.
- The guides, for people, are in Hebrew; the reference, for developers and
  agents, is in English.
- The guides describe one recommended path. An alternative appears only
  where it genuinely helps, marked as such.
- Every command, file and variable named in a document exists. Change the
  document in the same pull request as the code.
- Nothing here describes a private tool, a person or a project outside this
  repository.
