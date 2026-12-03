# Security

> **Advanced** · The threat model and controls. Reporting a vulnerability: [at the end](#reporting). All documents: [docs/README.md](README.md).

What the template defends against, how, and which test holds each control in
place. Every control here is in `src/core` and applies however the site layer
is designed — see `docs/CAPABILITIES.md` for what remains the site's job.

## Threat model

A small business site with one or a few administrators. The realistic threats
are:

- **Account takeover** of the admin: password guessing, a stolen session, a
  cross-site request riding on a signed-in browser.
- **Injected content**: markup in rich text, an uploaded SVG, structured data
  or a URL that turns into script or a phishing page on the business's domain.
- **Enquiry abuse**: spam floods, scripted submissions, a visitor locked out by
  someone else's traffic, and personal data leaking from the inbox.
- **Configuration mistakes**: the wrong database, a token with too much power,
  a development secret in production, a committed secret.
- **Supply chain**: a vulnerable or hijacked dependency, a moved CI action.

Out of scope: a compromised hosting account or database provider, and an
administrator acting maliciously (the audit log helps reconstruct it after).

## Sign-in and sessions

- **Production accepts only Google sign-in** (OIDC with PKCE, a nonce, a
  single-use server-side state and a browser-bound state cookie) for the
  addresses in `ADMIN_EMAILS`. Password sign-in exists for development and
  preview only and is refused in production whatever is configured.
- **Sessions are server-side**: an opaque cookie whose hash is stored in the
  admin database; 12 hours absolute, 45 minutes idle; sign-out revokes the
  row. `__Host-` cookie, `Secure` and `SameSite=Lax` when served over https.
  Removing an address from `ADMIN_EMAILS` takes effect on its next request.
- **Every admin page and every admin API route** checks the session on the
  server (`requireAdmin`, `withAdmin`); the browser guards are a convenience on
  top (`tests/auth-session.test.ts`, `tests/e2e/auth-session.spec.ts`).
- **Brute force**: 8 sign-in attempts per network per 10 minutes, then a
  15-minute lock; and **30 wrong passwords per hour across the whole site**,
  then password sign-in waits an hour (Google is unaffected) — a guesser with
  many networks gets no further (`tests/security-regressions.test.ts`).

There are no roles: every admin may do everything. Routes declare the scope
they need (`src/core/api/scopes.ts`) so roles can be added in one place later.

## Request integrity

- **CSRF**: every admin write carries a token bound to the session (HMAC under
  a key derived for that purpose only), and passes an Origin/Referer check.
- **Sec-Fetch-Site**: an admin API request with a session cookie that a
  browser marks `same-site` or `cross-site` is refused and recorded.
- **Optimistic versions**: saving or restoring an entry that changed since the
  screen loaded is refused (409), never silently overwritten.
- **Rate limits** are counted atomically in the database (one statement
  decides and counts, so a parallel burst cannot slip through), keyed by the
  route template rather than the full path (so a sweep over many ids is one
  bucket): 240 admin API calls and 60 writes a minute, 30 uploads per 10
  minutes.
- **The client address** used for limits comes from `X-Forwarded-For`,
  counted from the right by `TRUSTED_PROXY_COUNT`; a single-address header is
  read only when `CLIENT_IP_HEADER` names it. Addresses are stored truncated
  and hashed.

## Output safety

- **Content-Security-Policy** with a per-request nonce and `strict-dynamic`
  for scripts; no `unsafe-inline` for styles; no `style=` attributes. Dynamic
  CSS goes through `NoncedStyle`/`ScopedStyles`, whose serialiser refuses any
  value that could leave its declaration (`tests/security.test.ts`).
  `CSP_SCRIPT_SRC_EXTRA`/`CSP_CONNECT_SRC_EXTRA` are the only way to widen it.
- **The proxy runs on every path** except Next's own static assets (an exact
  matcher), and adds the security headers to the responses it returns itself,
  redirects included.
- **Rich text** is stored as Markdown, sanitised on write and again on render
  (`sanitize-html` allow-list); links and redirects go through one URL policy
  (`src/core/security/urls.ts`, `redirect.ts`) — no `javascript:`, no open
  redirect.
- **JSON-LD** is serialised so it cannot close its own `<script>`; an editor's
  extra structured data cannot change the `@type` or `@context`.
- **The share image** (`/og`) draws only published titles and settings, never
  text from its URL, so it cannot be used to mint phishing cards in the
  business's name.
- Headers on every response: HSTS (production, with `preload`),
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`
  and a restrictive `Permissions-Policy`.

## Uploads

- Type is decided from the file's bytes, not its name or claimed type; a
  4 MB ceiling for uploads through the admin (under Vercel's 4.5 MB request
  limit), 8 MB for files declared in code; an allow-list of image and
  document types.
- **SVG** passes a strict tokenizer and allow-list of elements, attributes and
  namespaces (`src/core/media/svg.ts`, no dependencies): scripts, event
  handlers, external references, entity tricks and prefixed namespaces are
  refused, while the metadata design tools add is accepted.
- Files the site serves itself are sent with their own sandboxing CSP, so even
  a file that slipped through cannot run in the site's origin. Production
  refuses local file storage; a "private" bucket equal to the public one is
  refused.
- An image is uploaded as meaningful (a description is required) or
  decorative (empty alt on purpose); deleting a file in use is warned about
  with the list of what uses it.

## Forms and enquiries

- **Stored first**: an enquiry is validated and stored before any e-mail;
  delivery failures are retried and never lose the enquiry.
- **Spam**: a honeypot; a signed render token (missing, malformed or forged →
  quarantined as spam but answered like a success, so a script learns
  nothing; sent too fast → +60; expired → +40); a link count; duplicates within
  10 minutes collapse.
- **Two limits per network**: a generous ceiling of 30 posts per 10 minutes
  before anything is parsed, and 5 *valid* enquiries per 10 minutes — a
  visitor correcting a field is never counted, so nobody behind a shared
  mobile address is locked out by typos. An IPv6 /48 (one customer's
  allocation of 65,536 /64s) has a ceiling of its own, 10 valid enquiries per
  10 minutes, so rotating through its networks does not multiply the limit.
  When the visitor's address cannot be known (`TRUSTED_PROXY_COUNT=0`, a
  missing header) everyone shares one bucket, which is wider (300 posts, 30
  valid enquiries) and never locks out beyond its window. An `address:port`
  entry is read as its address.
- **Without JavaScript** the form posts natively and the outcome travels back
  in an encrypted, page-bound cookie: nothing the visitor typed is ever in a
  URL. The page a post returns to is judged after decoding, so it can never be
  an API address.
- Cross-origin posts are refused. Bodies are bounded as they arrive.
- **Personal data**: the inbox and its API answer only to a session; the CSV
  export neutralises spreadsheet formulas; enquiries can be anonymised;
  deleted enquiries and spam are purged after the owner's retention window.
- **Reply-To** in the notification is the visitor's address only when it is a
  single well-formed address — it cannot add a header or a recipient.

## Data separation

- **Two databases**: published content in the content database (`CONTENT_DB_URL`), which the
  website reads through a **read-only token**; drafts, enquiries, sessions,
  the audit log and media metadata in the admin database (`ADMIN_DB_URL`). A bug or a leaked
  read token on the public side cannot write or reach anything private.
- The read connection also refuses writes in code: `isWriteStatement()` strips
  strings and comments and judges every statement (catching `WITH … INSERT`
  and multiple statements); local files are opened with `PRAGMA query_only`.
- The environment check refuses a read token equal to the write token, an
  admin token shared with the content database, and a token embedded in a URL.
- **Database preflight**: every `npm run bootstrap` reads both databases'
  environment stamps first and stops, changing nothing, if they belong to
  another environment, are swapped, or were updated by newer code.

## Secrets and configuration

- Secrets live only in the environment. `SESSION_SECRET` is the root key;
  each use (CSRF, form tokens, sealed values) gets its own derived key (HKDF),
  so a value made for one purpose cannot pass as another.
- A production or preview process with the development session secret
  refuses to start, and so does any Vercel preview or production deployment
  with it, whatever `APP_ENV` says. On Vercel, an `APP_ENV` that disagrees with
  `VERCEL_ENV` (production not running as `production`, a preview running as
  `production` or `development`) fails the deployment check and the build.
- The test switches `DISABLE_RATE_LIMIT` and `QA_FIXTURES` are honoured only
  on a developer's computer (`APP_ENV=development`) or a preview build served
  at a loopback address (CI); anywhere a visitor can reach they are ignored and
  reported, so a value copied from a test setup cannot switch off the
  brute-force limits.
- In production, a database, e-mail or storage address that would carry its
  token in plain text (`http://`, `ws://`, other than to this machine) fails
  the deployment check.
- The deployment preflight (`npm run env:check:deploy`, run by
  `npm run build`) lists every missing or unsafe setting. An invalid optional
  value is reported and ignored rather than taking the public site down.
- The site's own address — the CSRF origin it accepts besides the request's,
  the Google redirect, canonical links, Secure cookies and HSTS on a preview —
  is `SITE_URL`, or, left unset on Vercel, the address Vercel's system
  variables give the deployment (chosen by `VERCEL_ENV`, bare host names only).
  It is never taken from the request: not Host, not X-Forwarded-Host
  (`src/core/env/site-url.ts`).
- `npm run check:secrets` scans every tracked text file — docs and tests
  included — for 11 kinds of credential; a deliberate fake value says
  `secret-scan: allow` on its line.
- `/api/cron` requires `CRON_SECRET`, compared in constant time.

## Supply chain and CI

- `package-lock.json` is committed; CI installs with `npm ci`.
- CI fails on a high or critical advisory in production dependencies
  (`npm audit --omit=dev --audit-level=high`). Every other advisory,
  development tools included, is reported in the job summary without failing
  (`npm run deps:audit`).
- Dependabot proposes npm and GitHub Actions updates weekly, grouped, with a
  7-day cool-down for routine bumps; security updates open as soon as a fix
  is released. Only the routine minor and patch updates of development tools
  and of GitHub's own `actions/*` merge themselves, and only after both CI
  jobs pass and when the lockfile shows nothing the site runs has moved. What the site runs, majors, security updates and third-party
  actions wait for a person. The routine, the merge rules and the GitHub
  settings it needs: [DEPENDENCIES.md](DEPENDENCIES.md).
- Workflows run with `permissions: contents: read`, actions pinned to commit
  SHAs (a test checks every one), and `persist-credentials: false`. The one
  job that can write, CI's Dependabot merge job, installs nothing, restores no
  cache, runs nothing from the pull request and takes its rules from the base
  branch. The database workflow runs only from `main`, and changing
  production requires typing `production` — checks that stop mistakes. What
  keeps other branches from the production database secrets is the
  `production` environment restricted to `main` (docs/DEPLOY.md, "Schema
  changes"); set it before storing the secrets. Where a repository cannot
  have that environment and rule, the production database commands run from
  a computer with the secrets file instead; production's tokens never go in
  repository secrets, which every branch can read (docs/DEPLOY.md, step 8).

## Audit and security events

- Every admin write is recorded in the audit log with secrets redacted; the
  System screen shows it. Kept two years; the owner cannot shorten it.
- Refused requests (cross-origin writes, CSRF failures, failed sign-ins,
  cross-site API calls) are counted per window and kept verbatim only a few
  times, so a flood cannot fill the database.

## Known limits

- One permission level for every admin.
- No step-up re-authentication before sensitive actions (there are no API
  keys, secrets or integrations left to protect with it); the session windows
  above are the control.
- No CSP violation reporting endpoint.
- `img-src` allows any https origin, so content can embed remote images.
- A form's render token proves the form was displayed, not that it is fresh:
  one fetched page can vouch for many posts (a token older than six hours
  only adds to the spam score). The limits above are what bound a script that
  fetches the page; a site that draws scripted spam anyway needs a challenge
  (e.g. Cloudflare Turnstile) added by the developer.
- No screen lists or ends other admins' sessions; see "If access must be cut
  off" below.
- HSTS in production carries `includeSubDomains; preload` for two years. When
  the site is served at the bare domain (`example.co.il`), every subdomain of
  it must serve https before the first production deploy: an http-only
  `mail.` or camera subdomain stops opening, for two years, in every browser
  that visited the site. Change `hstsPolicy` in `src/core/security/csp.ts` if
  the domain has such a subdomain.

## If access must be cut off

- **An admin address must lose access**: remove it from `ADMIN_EMAILS` and
  redeploy. Every session of that address is refused from its next request.
- **Every session must end now** (a lost laptop, a leaked cookie): sign-out
  ends only the browser it is pressed in, and rotating `SESSION_SECRET` does
  not end sessions (they are rows in the admin database). Run against the
  admin database, e.g. `turso db shell <admin-db>`:
  `UPDATE sessions SET revoked_at = strftime('%s','now') * 1000 WHERE revoked_at IS NULL;`
- **The preview password leaked**: set a new `ADMIN_PASSWORD_HASH`, redeploy,
  and end every session as above — sessions opened with the old password
  outlive the change.
- **A secret leaked**: issue a new one at its provider (Google, Turso, R2,
  Resend), replace it in the hosting panel and redeploy. A new
  `SESSION_SECRET` invalidates open admin screens' CSRF tokens and forms
  rendered before it, which is harmless.
- Dev-only dependencies currently carry a `picomatch` advisory with no fixed
  release; it does not ship in the site, and no pattern here reaches the
  vulnerable case. The assessment: [DEPENDENCIES.md](DEPENDENCIES.md),
  "Current exceptions".

## Reporting

Please report a suspected vulnerability privately to the repository owner
(GitHub → Security → Report a vulnerability, once enabled), with a
reproduction. Do not open a public issue.
