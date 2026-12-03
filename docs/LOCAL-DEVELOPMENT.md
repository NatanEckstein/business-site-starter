# Working on your own computer

> **Reference** · For developers, and for anyone who prefers to run the site
> and an AI agent on their own machine — or in any standard development
> environment with Node.js (a dev container, GitHub Codespaces). The guided
> path for everyone else, in Hebrew and in the browser only, starts at
> [`docs/guides/1-infrastructure.md`](guides/1-infrastructure.md).

From this template to a site running on your computer, built for your
business with an AI coding agent (or by hand). Nothing here needs an account
at a hosting provider or costs money; putting it online is
[Going live](DEPLOY.md) — or the Hebrew guide above, which can come first:
the infrastructure can be set up before the design, and the content written
here is loaded into it later with `npm run content` or the Content workflow.

## What you need

| | |
|---|---|
| A GitHub account | Free, at [github.com](https://github.com). Your site's code lives in your own repository. |
| Node.js 22.12 or later (24 LTS recommended) | From [nodejs.org](https://nodejs.org). Check with `node --version`. |
| Git | From [git-scm.com](https://git-scm.com), or GitHub Desktop. |
| An AI coding agent (recommended) | One that can read files and run commands in your project: Claude Code, OpenAI Codex, Cursor, GitHub Copilot's agent mode, and the like. The instructions for agents are in [`AGENTS.md`](../AGENTS.md), which most of these read by themselves. |

The setup is checked on Linux; macOS and Windows are expected to work the
same way. Allow ten minutes to get the example site running.

## 1. Create your own repository

On the [template's GitHub page](https://github.com/NatanEckstein/business-site-starter), press **Use this template → Create a new
repository**. Choose the owner and a name (e.g. `my-business-site`), keep it
**Private**, and create it. Your repository starts with all of the template's
files and none of its history; nothing you do there affects the template.

If the button is not there, clone the template and push it to a new empty
repository of your own:

```bash
git clone https://github.com/NatanEckstein/business-site-starter.git my-business-site
cd my-business-site
git remote rename origin template
git remote add origin https://github.com/<you>/my-business-site.git
git push -u origin main
```

## 2. Put it on your computer

```bash
git clone https://github.com/<you>/my-business-site.git
cd my-business-site
```

## 3. Start your AI agent in that folder

Open the folder in your agent (start it from a terminal in the folder, or
open the folder in your editor). It reads `AGENTS.md` — Claude Code reads
`CLAUDE.md`, which includes it — and learns what the template already does,
where the site's work goes, and what to ask you.

Then give it an opening request. Copy this one, or write your own:

```text
I want to build a website for my business from the template in this repository.
1. Read AGENTS.md and follow it.
2. Set the site up on my computer and show me that it runs.
3. Interview me about the business before you write content or design anything.
   Do not invent facts; ask me. Keep my answers in docs/site/BRIEF.md.
4. Propose a plan (pages, content, look and feel) and wait for my approval.
5. Build it, and run npm run verify before you tell me something is finished.
Whenever something needs me (an account, a payment, a sign-in, a decision),
stop and tell me exactly what to do and where. Never ask me to paste a secret
into the chat.
```

The same request in Hebrew, and how to connect an agent that runs in the
cloud instead (Claude Code on the web, Codex, Copilot, Cursor):
[`docs/guides/ai-agent.md`](guides/ai-agent.md).

### What the agent will ask you

The site is only as good as what the agent knows about the business. Have
answers, or the materials, ready:

- What the business sells, in a customer's words, and to whom.
- The one thing a visitor should do: call, send a WhatsApp message, fill in
  a form, come to the shop.
- What makes customers choose this business: a speciality, a guarantee, a
  person, a turnaround time.
- What customers ask before they buy — these become the content.
- What can be shown: real photos, a logo, real projects, real customer
  quotes (with their permission). The template never invents any of these.
- Contact details, address, opening hours, social links.
- A sense of style: sites you like, colours the business already uses.

### What stays with you

The agent writes code and content, runs the checks and explains each step.
You decide what the business says about itself, approve the plan and the
design, and do anything that needs your identity: opening accounts,
payments, signing in to providers.

## 4. Run the site locally

The agent does this as its first step. By hand:

```bash
npm ci
npm run setup
npm run dev
```

`npm run setup` creates `.env.local` (with a random session secret and a
local password sign-in), creates two local SQLite databases in `.data/`, and
loads the starter pages and the example site. It prints the admin address,
e-mail and a password, once. Running it again is safe: it never changes
existing settings and never brings back content you edited or deleted.

**Check:**

- <http://localhost:3000> shows the example site ("עסק לדוגמה").
- <http://localhost:3000/admin> accepts the e-mail and password that setup
  printed, and opens the dashboard. The sign-in page notes that Google
  sign-in is not set up: expected on your computer; it is set up when the
  site goes live.

Look around the local admin as much as you like, but while the agent builds
the site, ask it for content changes instead of saving them in the admin:
whatever is saved there counts as the owner's own edit, and the content in
code leaves it alone from then on. After hand-over, the admin is the owner's.

## 5. Build the site

What building means here, in order — the agent follows the full workflow in
[`.claude/skills/build-site/SKILL.md`](../.claude/skills/build-site/SKILL.md),
which a person can read and follow just as well:

1. **The business details** — name, contact, hours, menus, SEO defaults.
2. **The content model** — which kinds of content this business has
   (services, projects, a menu, a team, a blog — or none of these), and the
   fields of each. The example site's types are a starting point to rename,
   change or remove.
3. **The look** — colours, fonts, spacing; every colour pair is measured for
   readability.
4. **The pages** — real React pages, designed for their purpose.
5. **The content** — written in code (`src/site/content/`) and loaded with
   `npm run content`, so it can be reviewed, repeated and loaded into the live
   site later.
6. **Checks** — `npm run verify` after every change.

Look at the site in your browser as it grows, on your phone too (the dev
server prints a network address). Commit often and push to GitHub: every
push runs the same checks in GitHub Actions (the **Actions** tab).

## If something goes wrong

| Problem | What to do |
|---|---|
| `npm ci` warns `EBADENGINE`, or a command fails with a syntax error | Node.js is too old: install 22.12 or later (`node --version` to check). |
| Port 3000 is taken | `npx next dev -p 3001`, and open that port instead. |
| Lost the admin password | Delete the value after `ADMIN_PASSWORD_HASH=` in `.env.local` and run `npm run setup` again: it prints a new password and changes nothing else. |
| Want a clean local start | Stop the dev server, delete the `.data/` folder, run `npm run setup`. This deletes local content and enquiries only. |
| `npm run verify` fails | Read the first failure: it names the file and the rule. Ask your agent to fix the cause; the house rules forbid weakening a test to make it pass. |
| Anything else | `npm run env:check` says what the environment has and lacks. |

## Next

When the site looks and reads right on your computer:
[Going live](DEPLOY.md) (or, in Hebrew, [the infrastructure guide](guides/1-infrastructure.md)),
then [launch and hand-over](guides/3-launch.md).
