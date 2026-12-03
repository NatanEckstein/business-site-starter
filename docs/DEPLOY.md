# Going live

> **Reference** · The guided path, in Hebrew and in the browser only, is
> [`guides/1-infrastructure.md`](guides/1-infrastructure.md) (then
> [building](guides/2-build.md) and [launch](guides/3-launch.md)). This
> document is its technical counterpart: the same steps with the command
> line, every setting explained, other hosts, preview environments and
> schema changes — for developers, AI agents and anyone who wants the detail.

This guide takes a site and puts it on the internet — before its design and
content (the infrastructure can come first; the content is loaded into it
later) or after building it on your computer: the accounts to open, the resources to create, the values to set,
the first deployment, your domain, and a preview environment. It documents
**one path end to end** — Vercel for hosting, Turso for the two databases,
Cloudflare R2 for uploaded images, Google for the owner's sign-in, and
optionally Resend for e-mail. Other hosts can run the app (it is a standard
Next.js server), but this is the path the template is built and checked
against.

Plan on one to two hours the first time. Each step says why it is needed,
what to do, and how to know it worked.

> **Working with an AI agent?** It can run the commands here, explain any
> screen and check the result — but opening accounts, accepting terms, adding
> a payment method and signing in to providers are yours. Keep secret values
> out of the chat where you can: type them into the hosting panel or a file
> outside the repository yourself, and tell the agent where they are.

## Contents

- [Before you start](#before-you-start): accounts and costs, the values you will collect
- [1. Databases (Turso)](#1-databases-turso)
- [2. File storage (Cloudflare R2)](#2-file-storage-cloudflare-r2)
- [3. The hosting project (Vercel)](#3-the-hosting-project-vercel)
- [4. Owner sign-in (Google)](#4-owner-sign-in-google)
- [5. E-mail notifications (optional, Resend)](#5-e-mail-notifications-optional-resend)
- [6. Prepare the databases](#6-prepare-the-databases)
- [7. Set the variables and deploy](#7-set-the-variables-and-deploy)
- [8. GitHub secrets for the Content and Database workflows](#8-github-secrets-for-the-content-and-database-workflows)
- [9. Your domain](#9-your-domain)
- [10. A preview environment (recommended)](#10-a-preview-environment-recommended)
- Reference: [What each setting is for](#what-each-setting-is-for) ·
  [The site's address](#the-sites-address) · [Content](#content) ·
  [Schema changes](#schema-changes) · [Running it outside Vercel](#running-it-outside-vercel) ·
  [What is verified](#what-is-verified)

## Before you start

You need the site's repository on GitHub. The steps that run commands need a
computer (or any development environment) with the repository and Node.js;
each of them also has a way in the browser, named in the step.

### Accounts, and what they cost

Prices and free allowances change; check each provider's pricing page
before you commit.

| Service | What it does here | Needed | Cost |
|---|---|---|---|
| [GitHub](https://github.com) | The code, the automatic checks (CI), the Content and Database workflows | Yes | Free |
| [Vercel](https://vercel.com) | Runs the website and the admin; the daily maintenance job | Yes, on this path | The free Hobby plan is for **personal, non-commercial use only**; a business website needs a paid plan (Pro). See Vercel's [fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines) and [pricing](https://vercel.com/pricing) |
| [Turso](https://turso.tech) | The two databases | Yes | Has a free plan that is enough for a typical business site ([pricing](https://turso.tech/pricing)) |
| [Cloudflare](https://www.cloudflare.com) (R2) | Stores the images the owner uploads | Yes | A free monthly allowance; Cloudflare may ask for a payment method to turn R2 on ([pricing](https://developers.cloudflare.com/r2/pricing/)) |
| [Google Cloud](https://console.cloud.google.com) | The owner signs in to the admin with their Google account | Yes | Free |
| [Resend](https://resend.com) | E-mails the owner when an enquiry arrives | No — without it enquiries are still kept in the admin inbox | Has a free plan |
| A domain registrar | The site's address (`example.co.il`) and the media address (`media.example.co.il`) | Not to start; before real images are uploaded (step 2) | A yearly fee |

Nothing here is needed to run the site on your computer.

**Whose accounts?** If you build the site for someone else, decide now who
will own each account after hand-over. The simplest is to open them in the
business's name (with an e-mail address the business controls) and add
yourself as a member; otherwise, plan to transfer them. Either way, list them
in the hand-over notes ([launch and hand-over](guides/3-launch.md)).

### The values you will collect

Keep them in one file **outside** the repository as you go, readable only
by you, and in a password manager:

```bash
mkdir -p ~/secrets && touch ~/secrets/mysite-production.env && chmod 600 ~/secrets/mysite-production.env
```

(`mysite` is a short name for the site; on Windows, run this and the other
shell commands in WSL or Git Bash.) Each value goes on its own line as
`NAME=value`. The steps below add to this file, step 6 reads it, and step 7
pastes it into the hosting panel. **Never** commit these values, and never
put them in `.env.example`.

| Value | Step | Secret |
|---|---|---|
| `CONTENT_DB_URL`, `ADMIN_DB_URL` | 1 | no |
| `CONTENT_DB_READ_TOKEN`, `CONTENT_DB_WRITE_TOKEN`, `ADMIN_DB_AUTH_TOKEN` | 1 | **yes** |
| `S3_ENDPOINT`, `S3_PUBLIC_BUCKET`, `S3_PUBLIC_BASE_URL` (`S3_REGION=auto`) | 2 | no |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | 2 | **yes** |
| `GOOGLE_CLIENT_ID` | 4 | no |
| `GOOGLE_CLIENT_SECRET` | 4 | **yes** |
| `ADMIN_EMAILS` — the Google addresses allowed into the admin | 4 | no |
| `EMAIL_API_KEY` (and `EMAIL_FROM`, `EMAIL_API_URL`) | 5 | **yes** (the key) |
| `SESSION_SECRET`, `CRON_SECRET` — random, generated below | 7 | **yes** |

To generate a random secret (any system with Node.js):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

(`openssl rand -hex 32` does the same where OpenSSL is installed. Without a
terminal: 40 random letters and digits from a password manager's generator.)

## 1. Databases (Turso)

**Why:** the site keeps its content in two databases. The **content
database** holds only what is published; the public website reads it through
a read-only token, so even a leaked website token cannot change anything. The
**admin database** holds drafts, enquiries, sessions and the audit log, and the
public website never connects to it.

**Do:** install the Turso CLI and sign in
([install guide](https://docs.turso.tech/cli/installation); on macOS
`brew install tursodatabase/tap/turso`, on Linux or WSL
`curl -sSfL https://get.tur.so/install.sh | bash`), then `turso auth signup`
(or `turso auth login`). Create the two databases, then write their
addresses and tokens straight into the secrets file — the tokens never appear
on screen, so an AI agent can run this too:

```bash
turso db create mysite-content
turso db create mysite-admin
f=~/secrets/mysite-production.env
{
  echo "CONTENT_DB_URL=$(turso db show mysite-content --url)"
  echo "CONTENT_DB_READ_TOKEN=$(turso db tokens create mysite-content --read-only)"
  echo "CONTENT_DB_WRITE_TOKEN=$(turso db tokens create mysite-content)"
  echo "ADMIN_DB_URL=$(turso db show mysite-admin --url)"
  echo "ADMIN_DB_AUTH_TOKEN=$(turso db tokens create mysite-admin)"
} >> "$f"
```

The Turso web dashboard can do the same: create a database, copy its URL,
and create a token, choosing read-only for `CONTENT_DB_READ_TOKEN`; type the
values into the file yourself.

**Check:** `turso db list` shows both databases, and
`cut -d= -f1 ~/secrets/mysite-production.env` lists the five names (it shows
names only). Three tokens, all different:
the deployment check refuses a read token equal to the write token, an admin
token shared with the content database, and a token pasted into a URL
(`?authToken=`).

All five values are read on the server only. None carries Next's
`NEXT_PUBLIC_` prefix, which would copy a value into the browser, and none
may.

> **Tip:** a database far from the server that reads it makes every page
> slower. Vercel's functions run in Washington, D.C. (`iad1`) unless you
> choose otherwise (Project → Settings → Functions); create the databases in
> a location near that region.

## 2. File storage (Cloudflare R2)

**Why:** a hosting platform like Vercel has no permanent disk, so the images
the owner uploads are kept in an S3-compatible bucket and served from there.

**Do:**

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **R2
   Object Storage** and create a bucket, e.g. `mysite-media`
   → `S3_PUBLIC_BUCKET=mysite-media`.
2. Give the bucket a public address (bucket → **Settings** → public access):
   - **A custom domain** such as `media.example.co.il`, if the domain's DNS is
     managed in the same Cloudflare account. This is the address to use for a
     real site → `S3_PUBLIC_BASE_URL=https://media.example.co.il`.
   - Otherwise the bucket's **`r2.dev` address**. Cloudflare limits its rate
     and intends it for development only, so use it to get started and switch
     before the owner uploads real images.

   **Choose the final address before real images are uploaded** — the
   logo included, and images the content in code uploads: each image is
   saved with the address it was uploaded under, and the site lets the image
   optimiser load only from the current `S3_PUBLIC_BASE_URL`, so changing it
   later stops every earlier image from showing on the site until it is
   uploaded again. The Content workflow's `S3_PUBLIC_BASE_URL` (step 8) names
   the same address. The Hebrew guides put this choice at the start of
   building ([step 2 of the guides](guides/2-build.md#כתובת-קבועה-לתמונות)),
   where the first real image is uploaded.
3. Create an API token for the bucket (R2 → **Manage API tokens** → create a
   token with **Object Read & Write** permission, limited to this bucket). It
   shows three values: → `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and the
   S3 endpoint `https://<account-id>.r2.cloudflarestorage.com`
   → `S3_ENDPOINT`. Copy the secret now; it is shown once.
4. `S3_REGION=auto`.

Add the six values to the secrets file.

**Check:** open the public address with a file name that does not exist
(`https://media.example.co.il/nothing`): an error page from Cloudflare (not a
DNS failure) means the address is live.

Uploads are checked on the server (type from the file's bytes, size, a strict
SVG allow-list) whatever the bucket. Production never falls back to local
storage. Vercel refuses a request body over 4.5 MB before the app sees it,
so the admin accepts files up to 4 MB on every host, says so on the upload
screens, and refuses a larger file before sending it
(`src/core/media/limits.ts`). Files declared in code (`mediaFile()`) are not
sent in a request and may be up to 8 MB.

Other S3-compatible services (AWS S3, Backblaze B2) work with the same six
variables.

## 3. The hosting project (Vercel)

**Why:** the next steps need the site's address, and Vercel gives one as soon
as the project exists.

**Do:**

1. At [vercel.com/new](https://vercel.com/new), import the site's GitHub
   repository. Vercel recognises Next.js; leave the build settings as they
   are.
2. Press **Deploy**. **The first deployment is expected to fail**, at the
   deployment check that `npm run build` runs first: its log lists every
   missing setting and how to get it. Nothing is published.
3. Note the project's address: Project → **Settings → Domains** shows
   `<project>.vercel.app`. Until you connect your own domain (step 9), this is
   the site's production address.
4. Check Project → **Settings → Environment Variables**: "Automatically expose
   System Environment Variables" must be on (it is, for new projects). The
   site uses them to know its own address.

**Check:** the project exists and its deployment log ends with a list of
missing settings, starting with lines like `✗ SESSION_SECRET`.

From now on, Vercel deploys `main` to production on every push, and deploys
every other branch as a **preview**. Until step 10, a preview's build stops at
the same deployment check — that is the check protecting you, not a fault.
(To stop preview builds altogether: Project → Settings → Git → Ignored Build
Step.)

## 4. Owner sign-in (Google)

**Why:** in production the admin accepts only Google sign-in, and only for
the addresses in `ADMIN_EMAILS`. There are no passwords to leak or reset.

**Do:**

1. In the [Google Cloud console](https://console.cloud.google.com), create a
   project (the project picker → **New project**), e.g. named after the site.
2. Open **Google Auth Platform** (in older menus: APIs & Services → OAuth
   consent screen) → **Get started**: app name (the business's name), a
   support e-mail, audience **External**, a contact e-mail → **Create**.
3. **Clients → Create client** → application type **Web application** →
   under **Authorized redirect URIs** add
   `https://<project>.vercel.app/api/auth/google/callback` (the address from
   step 3; add your own domain's address too once you have it, step 9) →
   **Create**. Copy the **Client ID** → `GOOGLE_CLIENT_ID` and the **Client
   secret** → `GOOGLE_CLIENT_SECRET` (copy it now; newer consoles show it
   once).
4. **Audience**: either add every address that will sign in as a **test
   user**, or press **Publish app**. The site asks Google only for the
   sign-in basics (name and e-mail address), which Google does not require
   an app review for.
5. `ADMIN_EMAILS` — the Google accounts allowed into the admin, separated by
   commas: `owner@example.co.il,developer@example.com`. Any other account is
   refused even after Google signs it in.

Add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `ADMIN_EMAILS` to the
secrets file.

**Check:** after step 7, signing in at `/admin` with one of those accounts
reaches the dashboard. A Google page saying `redirect_uri_mismatch` means
the redirect URI in step 3 does not match the site's address exactly.

Password sign-in (`ADMIN_PASSWORD_HASH`) works locally and on preview
deployments only, and is refused in production whatever its value.

## 5. E-mail notifications (optional, Resend)

**Why:** so the owner hears about an enquiry without opening the admin.
Without it nothing is lost: every enquiry is stored in the admin inbox
**before** any e-mail is attempted, and the inbox says e-mail is off.

**Do:**

1. Sign up at [resend.com](https://resend.com), add your domain under
   **Domains**, and create the DNS records it shows at your domain's DNS
   provider. Sending from your own domain needs a domain (step 9 can come
   first).
2. Create an API key with sending access → `EMAIL_API_KEY`.
3. `EMAIL_API_URL=https://api.resend.com/emails` and
   `EMAIL_FROM=site@<your domain>` (an address on the verified domain). Add
   the three to the secrets file.

**Check:** after deploying, send the contact form; the enquiry page in the
admin shows the e-mail as sent. The notification goes to the "מייל לקבלת
פניות" address in Settings (or the public e-mail), with the visitor's address
as Reply-To. Any Resend-compatible HTTP API works.

Two optional variables decide the recipient when Settings do not:

| Variable | Use | Recipient, in order |
|---|---|---|
| `EMAIL_DEFAULT_TO` | A new site, before the owner fills in Settings: e.g. the admin's own address. | 1. `EMAIL_OVERRIDE_TO` · 2. "מייל לקבלת פניות" · 3. the public e-mail · 4. `EMAIL_DEFAULT_TO` |
| `EMAIL_OVERRIDE_TO` | **Preview / test environments only.** Every notification goes here, whatever Settings say, so a test enquiry never reaches a real business whose addresses the content holds. Production warns when it is set. | |

Without either, nothing changes. The System screen says where notifications
go.

A failed send is retried (1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours,
then at every scheduled maintenance run); the enquiry page shows the delivery
status. A **429** from the mail service — its rate limit, or its daily or
monthly sending quota (on Resend's free plan, 100 a day and 3,000 a month,
shared by every site that uses the same account) — is not counted towards
giving up for three days: the notification waits (the service's
`Retry-After`, else an hour for a quota and a minute for a rate limit) and is
tried again; the rest of that run's e-mails wait with it. The enquiry page
says that the quota was reached. The enquiry itself is stored before any
e-mail is attempted, whatever the mail service answers.

## 6. Prepare the databases

**Why:** the empty databases need the schema, a stamp saying which
environment they belong to, and the site's starting content. A deployment
never changes the schema or the content by itself.

**Three ways, the same work** (`npm run bootstrap` and `npm run db:seed`, with
the same checks):

- **From the admin, after step 7** — the simplest: sign in at `/admin`; the
  first item at the top of the screen, "מסדי הנתונים עוד לא הוכנו", leads to
  **מצב המערכת** → **הכנת מסדי הנתונים**. It uses the connections the site
  already has (`src/core/db/prepare.ts`), adopts the tables the site created
  by itself at the first sign-in, refuses databases stamped for another
  environment, and loads the starter content once. Until then the public site
  reads the empty database as empty (its home page says the site is ready for
  content).
- **From GitHub** — step 8 first, then the **Database** workflow (`check`,
  then `apply`) and the **Content** workflow (`check`, then `add`).
- **From your computer**, below.

**Do (from your computer):** add `APP_ENV=production` to the secrets file from step 1 (it already
holds the database values):

```bash
echo "APP_ENV=production" >> ~/secrets/mysite-production.env
```

Then, from the repository, in a terminal you close afterwards (bash or zsh;
on Windows, WSL or Git Bash):

```bash
set -a; . ~/secrets/mysite-production.env; set +a
export BOOTSTRAP_REMOTE_ONLY=true    # refuse a local database file by mistake
npm run bootstrap -- --check         # reads both databases, reports, changes nothing
npm run bootstrap                    # creates the schema and stamps both databases
npm run db:seed                      # the content in src/site/content/, once
```

If the content in `src/site/content/` includes files (`mediaFile(…)`), put
the six `S3_*` values from step 2 in the same file first: the seed uploads
them to the bucket. Forgot them? The seed still writes everything else,
leaves the fields that use a file empty and lists the files as waiting; add
the values and run `npm run content -- update --confirm production` to
upload them and fill those fields.

**Check:** the second command ends with each migration "בוצעה"; `db:seed`
prints what it added and a run id. Running `npm run bootstrap -- --check`
again reports nothing to do.

What protects you here: the first run stamps each database with its role and
environment; every later run reads the stamp first and stops — changing
nothing — if the databases belong to another environment, if the two URLs are
swapped, or if they were updated by newer code. `npm run db:seed` records that
it ran and never runs twice on the same database; later content changes go
through `npm run content` ([Content](#content)).


## 7. Set the variables and deploy

**Do:** add the two random secrets and `TRUSTED_PROXY_COUNT` to the secrets
file:

```bash
f=~/secrets/mysite-production.env
echo "SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" >> "$f"
echo "CRON_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" >> "$f"
echo "TRUSTED_PROXY_COUNT=1" >> "$f"
```

Then, in Vercel, Project → **Settings → Environment Variables**, add every
line of the file for the **Production** environment only (untick Preview and
Development): open the file, copy its contents, and paste them into the first
field — Vercel splits `NAME=value` lines into separate variables. The file
should now hold:

```bash
APP_ENV=production
SESSION_SECRET=<random, see "Before you start">
CRON_SECRET=<a different random value>
CONTENT_DB_URL=…
CONTENT_DB_READ_TOKEN=…
CONTENT_DB_WRITE_TOKEN=…
ADMIN_DB_URL=…
ADMIN_DB_AUTH_TOKEN=…
ADMIN_EMAILS=…
GOOGLE_CLIENT_ID=…
GOOGLE_CLIENT_SECRET=…
S3_ENDPOINT=…
S3_REGION=auto
S3_ACCESS_KEY_ID=…
S3_SECRET_ACCESS_KEY=…
S3_PUBLIC_BUCKET=…
S3_PUBLIC_BASE_URL=…
TRUSTED_PROXY_COUNT=1
# Optional, step 5:
EMAIL_API_URL=https://api.resend.com/emails
EMAIL_API_KEY=…
EMAIL_FROM=…
```

Leave `SITE_URL` unset for now: on Vercel the site then uses the project's
production address ([The site's address](#the-sites-address)). Then
**Deployments → the latest → ⋯ → Redeploy** — a change to a variable reaches
only deployments made after it.

To see the deployment check's verdict before deploying, put the same values in
a file outside the repository and run
`set -a; . that-file; set +a; npm run env:check:deploy`. It judges that file
alone — your computer's `.env.local` is set aside — so it reports `SITE_URL`
missing unless you add `SITE_URL=https://<address>` for the check: only
Vercel fills it in by itself.

**Check:**

```bash
curl -s https://<address>/api/health          # {"status":"ok"}
curl -s -H "Authorization: Bearer <CRON_SECRET>" "https://<address>/api/cron?check=1"
```

The second answers which site and environment it reached and how maintenance
last went, without running anything. Then sign in at `https://<address>/admin`
with an address from `ADMIN_EMAILS`, and open **מצב המערכת** (System): it lists
the environment's state and the scheduled maintenance.

The site starts **hidden from search engines**, and the owner can edit and
publish at once. Opening it to search engines is the launch step:
[launch and hand-over](guides/3-launch.md).

`vercel.json` schedules the maintenance job (`/api/cron`) once a day; Vercel
runs scheduled jobs on production deployments only and sends `CRON_SECRET`
with each call by itself. To run it hourly (where your plan allows), change
the schedule to `"17 * * * *"` and set `MAINTENANCE_INTERVAL_MINUTES=60` so
the admin's "maintenance is overdue" warning matches.

## 8. GitHub secrets for the Content and Database workflows

**Why:** to load content changes and apply schema upgrades from GitHub
(Actions → **Content** / **Database** → Run workflow), with no secrets on
anyone's computer. Optional, but it is the convenient way to keep changing a
live site — and the way an AI agent's work reaches it without the agent
seeing a secret. (Schema upgrades alone need none of this: the admin's
"הכנת מסדי הנתונים" button applies them too.)

**Where the secrets can live.** Both workflows read either; a first job
decides, seeing only whether a name is set
(`.github/scripts/secrets-source.sh`):

| | Repository secrets | A GitHub environment |
|---|---|---|
| Names | prefixed with the environment: `PRODUCTION_CONTENT_DB_URL`, `PREVIEW_CONTENT_DB_URL`, … | unprefixed (`CONTENT_DB_URL`, …), in an environment named `production` or `preview` |
| Available | every GitHub plan, private repositories included | public repositories on every plan; private ones on GitHub Pro, Team or Enterprise (GitHub's own availability notes, as of December 2026) |
| Who can read them | any workflow run from any branch — anyone, or any agent, who can push a branch to the repository | only jobs that name the environment, from the branches its deployment-branch rule allows |
| Fits | a site with one owner, or collaborators the owner trusts with the live data | a repository with collaborators, or an agent, that should not reach the live databases |

When the repository secrets for the chosen environment are set, they are
used; otherwise the environment's. A production run never falls back to the
preview's names, or the reverse. Whichever you use, the workflows' own
guards — production from `main` only, `confirm=production` for every write —
are mistake guards, not a security boundary: they live in files any branch
can change.

**Do — repository secrets:** in the site's repository, **Settings → Secrets
and variables → Actions → New repository secret**:
`PRODUCTION_CONTENT_DB_URL`, `PRODUCTION_CONTENT_DB_WRITE_TOKEN`,
`PRODUCTION_ADMIN_DB_URL`, `PRODUCTION_ADMIN_DB_AUTH_TOKEN` — and, if the
content in code includes files, `PRODUCTION_S3_ENDPOINT`,
`PRODUCTION_S3_REGION`, `PRODUCTION_S3_ACCESS_KEY_ID`,
`PRODUCTION_S3_SECRET_ACCESS_KEY`, `PRODUCTION_S3_PUBLIC_BUCKET`,
`PRODUCTION_S3_PUBLIC_BASE_URL`. The same with `PREVIEW_` for step 10.

**Do — a GitHub environment:**

1. **Settings → Environments → New environment** `production`.
2. **Deployment branches and tags** → **Selected branches and tags** → add
   `main`. Do this **before** adding secrets: this rule is what keeps
   another branch from reading production's secrets. Add required reviewers
   too, where your GitHub plan offers them.
3. **Environment secrets**: `CONTENT_DB_URL`, `CONTENT_DB_WRITE_TOKEN`,
   `ADMIN_DB_URL`, `ADMIN_DB_AUTH_TOKEN` — and, if the content in code
   includes files, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`,
   `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BUCKET`, `S3_PUBLIC_BASE_URL`.

**Check:** Actions → **Database** → Run workflow from `main` with
`environment=production`, `mode=check`: it reports both databases at the
current schema. Actions → **Content** → `environment=production`,
`action=check`: its summary lists what the code would change. The first job
of each run says which secrets it used.

## 9. Your domain

**Why:** the business's own address, and a stable one for Google sign-in,
e-mail and search engines.

**Do:**

1. Buy the domain from a registrar (for `.co.il`, a registrar accredited by
   the Israel Internet Association).
2. Vercel → Project → **Settings → Domains** → add `www.example.co.il` and
   `example.co.il`, letting Vercel redirect one to the other. Create the DNS
   records Vercel shows at your registrar or DNS provider, and wait until both
   show as valid; Vercel issues the https certificate itself.
3. **Prefer `www.` as the main address.** In production the site sends a
   strict HTTPS policy (HSTS) that includes subdomains, for two years. Served
   at the bare domain, that covers every `*.example.co.il` — an http-only
   subdomain (a camera, an old mail page) would stop opening in every browser
   that visited the site. Served at `www.`, it covers only `*.www.`. If you
   must use the bare domain, make sure every subdomain serves https first
   ([SECURITY.md](SECURITY.md#known-limits)).
4. Set `SITE_URL=https://www.example.co.il` (Production only) and redeploy.
5. In Google Cloud (step 4), add
   `https://www.example.co.il/api/auth/google/callback` to the client's
   redirect URIs.
6. Optional: the e-mail domain (step 5). The media bucket's address should
   already be on the domain (step 2). Changing `S3_PUBLIC_BASE_URL` now
   stops every image uploaded under the old address from showing on the
   site, until each is uploaded again and chosen again where it is used.

**Check:** `https://www.example.co.il/api/health` answers `{"status":"ok"}`,
the bare domain redirects to it, and signing in to the admin works at the new
address. The System screen shows the site address in use.

## 10. A preview environment (recommended)

**Why:** a second copy of the site, with its own databases, where changes can
be seen and checked before they reach the live site — including by the owner.
It never touches production data.

**Do:**

1. Create a branch named `preview` and push it. Vercel gives it a fixed
   address (Project → Deployments → the branch's deployment → its domains).
2. Create a second pair of Turso databases and tokens (step 1, e.g.
   `mysite-preview-content`, `mysite-preview-admin`) — **never** production's.
3. Create a second R2 bucket and token (step 2, e.g. `mysite-media-preview`;
   the `r2.dev` address is fine here). Vercel has no writable disk, so a
   preview without storage cannot accept uploads.
4. In Vercel, add variables for the **Preview** environment only:
   `APP_ENV=preview`, a `SESSION_SECRET` of its own (a preview without one
   does not build), the five preview database values, the six preview `S3_*`
   values, `ADMIN_EMAILS`, and a password for signing in:
   `ADMIN_PASSWORD_HASH` from `npm run hash:password` (password sign-in works
   on previews; Google sign-in would need every preview address registered).
   `SITE_URL` may stay unset: a preview uses its branch's address.
5. Prepare the preview databases as in step 6: with the button in the
   preview's own admin, with the Database workflow (`environment=preview`),
   or from your computer with `APP_ENV=preview` and the preview values in
   their own file.
6. For the Content workflow: the preview values as repository secrets with
   the `PREVIEW_` prefix, or a GitHub environment `preview` as in step 8,
   with deployment branch `preview` (or all branches, if content may come
   from feature branches).

When you add a variable in Vercel, check which environments it is ticked
for: the panel can apply one value to all three at once, and
`APP_ENV=production` with production's tokens ticked for Preview would run
every pushed branch against the live data. The deployment check — and with
it the build — stops when `APP_ENV` and Vercel's own `VERCEL_ENV` disagree:
a Production deployment must run as `production`, a Preview one as
`preview`. The environment stamp from
step 6 also stops a preview run that points at production databases.

By default Vercel asks visitors of a preview deployment to sign in to Vercel
(Project → Settings → Deployment Protection). To show a preview to the owner,
use Vercel's share link or change that setting.

**Check:** the `preview` branch's deployment succeeds; sign in at its
`/admin` with the password; a change published there does not appear on the
live site.

## What each setting is for

`.env.example` marks every variable as one of:

- **[deploy]** — a production deployment does not build without it.
- **[feature]** — turns one capability on; without it that capability is off
  and the site says so.
- **[tests]** — automated tests only, on your computer or in CI; ignored in
  production, on every Vercel deployment and on a preview at a public address.

| Capability | Needs | Without it |
|---|---|---|
| The site and the admin | `SESSION_SECRET`, `SITE_URL` (on Vercel: see [The site's address](#the-sites-address)), both databases, `ADMIN_EMAILS`, Google sign-in, storage, `CRON_SECRET` | the build stops and lists what is missing |
| E-mail when an enquiry arrives | `EMAIL_API_URL`, `EMAIL_API_KEY`, `EMAIL_FROM` | enquiries are stored in the inbox; the inbox shows "not configured" |
| Private uploads (API only) | `S3_PRIVATE_BUCKET` | private uploads are refused |
| A third-party script (analytics, chat) | `CSP_SCRIPT_SRC_EXTRA`, `CSP_CONNECT_SRC_EXTRA` | the strict Content-Security-Policy blocks it |

`npm run env:check:deploy` — which `npm run build` runs first — checks all of
this and fails with a list of everything missing or unsafe, each with what it
is for and how to get it.

## The site's address

`SITE_URL` is the address canonical tags, the sitemap, e-mail links and the
Google sign-in redirect are built from. An explicit value always wins. On
Vercel it may be left unset, and the address Vercel gives the deployment is
used — read from Vercel's own system variables, never from the request:

| Deployment (`VERCEL_ENV`) | Address used when `SITE_URL` is unset |
|---|---|
| `production` | `VERCEL_PROJECT_PRODUCTION_URL`: the project's production domain (Vercel picks the shortest custom domain, else `<project>.vercel.app`) |
| `preview` | `VERCEL_BRANCH_URL`: the branch's fixed address; only for a deployment not made from a Git branch, `VERCEL_URL`, the deployment's own address, which changes every deployment (the preflight warns) |

The System screen and `npm run env:check` say which one is in use. This needs
"Automatically expose System Environment Variables" (Project → Settings →
Environment Variables), which is on for new projects.

Set `SITE_URL` explicitly when the site has a custom domain: Vercel's choice
is the shortest domain, which may be one that only redirects (an apex that
forwards to `www`), and adding a domain later would move the canonical
address — and the Google redirect, which must then be updated in Google
Cloud — on the next deployment. Outside Vercel nothing is inferred: set
`SITE_URL`, or a production build stops.

## Content

The content in `src/site/content/` reaches a deployed site only when someone
loads it — locally with `npm run content` and the environment's values, or
with the **Content** workflow (Actions → Content → Run workflow): `check`
first, then `add`, `update` or `replace`; `force` with the check's plan id to
overwrite what the owner changed; `undo` with a run id. It reads the database
secrets from repository secrets named for the environment, or from the GitHub
environment named `preview` or `production` (step 8), plus the `S3_*` values
when the content has files to upload. Production
content comes from `main` only, and every write to production needs
`confirm=production`. Deploying never loads content by itself. The full
picture, including what is protected and how to undo:
[CONTENT-FROM-CODE.md](CONTENT-FROM-CODE.md).

## Schema changes

*For developers changing the engine. Building a site — even adding content
types and fields — needs no schema change.*

The schema is code: `src/core/db/ddl.ts` is the frozen baseline (`0001_initial`)
and every later change is an additive upgrade appended to
`src/core/db/upgrades.ts` — a new table, index, or column with a default.

1. Append the upgrade (`{ id: '0002_<name>', statements: [...] }`).
2. Run `npm run db:pins` and paste its line into `RELEASED_ADMIN_UPGRADES` in
   `scripts/db/migrations.ts`. A pinned upgrade can never be edited again —
   append a new one instead.
3. **Before** deploying the code: run the **Database** workflow (Actions →
   Database → Run workflow, from `main`) with `environment=production`,
   `mode=check`, then `mode=apply` and `confirm=production`. It runs
   `npm run bootstrap` with the production database secrets (step 8). Running
   `npm run bootstrap` from your machine with the same variables (step 6) is
   equivalent.
4. Deploy.

Or deploy first and press **הכנת מסדי הנתונים** in the admin's System screen:
it appears there (and at the top of every admin screen) whenever a database
is behind the code, and runs the same migrations.

If a deployment ever runs ahead of its upgrade, the app applies pending admin
upgrades itself (and records them), so nothing breaks; the workflow then only
verifies.

Adding a **content type** or a field needs no schema change at all: entries
are stored as validated JSON.

## Running it outside Vercel

The app is a standard Next.js server (`npm run build`, then `npm run start`).
Elsewhere you must provide what Vercel provides here: `SITE_URL` (nothing is
inferred), https, a call to `/api/cron` with `Authorization: Bearer
<CRON_SECRET>` once a day from any scheduler, and a correct
`TRUSTED_PROXY_COUNT` / `CLIENT_IP_HEADER` for the proxies in front of the
app (see `.env.example`). The databases and storage stay as above; a local
SQLite file works only on a single server that keeps its disk. This path is
not documented step by step or checked by this repository.

## What is verified

- Local setup from a clean copy (`npm ci && npm run setup && npm run dev`) and
  everything in CI (types, lint, unit and integration tests, build, browser
  journeys against a production build with `APP_ENV=preview`).
- The deployment check's failure on a missing production configuration (a CI
  step).
- **Not verified from this repository:** an actual deployment to Vercel with
  Turso, R2, Google sign-in and Resend, and the providers' screens as
  described here, which change over time. If a screen differs, the value you
  need and what it is for stay the same; `npm run env:check:deploy` tells you
  what is still missing.
