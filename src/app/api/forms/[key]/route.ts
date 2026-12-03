import { type NextRequest, NextResponse } from 'next/server';
import { getForm } from '@core/forms/registry';
import { readSubmission, submitForm } from '@core/forms/service';
import { readFormPost, type PostedForm } from '@core/forms/post';
import { attachFormResult, clearFormResult } from '@core/forms/result';
import { formResultAnchor } from '@core/forms/fields';
import type { FormDefinition, FormResult } from '@core/forms/types';
import { rateLimit, rlKey, RATE_LIMITS } from '@core/security/rate-limit';
import { clientIpHash, clientWideNetworkHash } from '@core/util/request';
import { isSameOrigin } from '@core/security/csrf';
import { recordSecurityEvent } from '@core/security/events';
import { localRedirect, localRedirectPath } from '@core/security/redirect';
import { escapeHtml } from '@core/security/sanitize';
import { safeRedirectPath } from '@core/security/urls';
import { BodyTooLargeError, isFormBody, readFormData, readJsonObject } from '@core/api/body';
import { errorSummary } from '@core/util/errors';

/**
 * Public form submission.
 *
 * Layered protection, cheapest first: same-origin check, a generous per-network
 * ceiling on posts, a bounded body, honeypot, a signed render token, then
 * validation — and only a submission that passed validation counts against the
 * strict per-network limit on enquiries, so a visitor correcting a field (or
 * everyone behind one mobile carrier address) is never locked out. A
 * submission that gets through is stored before anything is sent anywhere, so a
 * notification failure can never lose an enquiry.
 *
 * Two ways in, one pipeline:
 *
 *   JSON        what `<SiteForm>` sends once its script runs. Answered with
 *               JSON: 200, 422 with an error per field, 4xx/5xx with a message.
 *   form body   what the browser sends itself — JavaScript off, blocked, or
 *               not loaded yet when the visitor pressed "send". Answered with a
 *               303 back to the page the form was on, the outcome sealed in a
 *               short-lived cookie (`@core/forms/result`). Nothing the visitor
 *               typed is ever put in the address, not even on failure.
 *               A caller that sends a form body and accepts only JSON is
 *               answered with JSON, like the first.
 *
 * Every check applies to both; neither is a way around the other.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Far above any real enquiry — a form of long text fields is a few kilobytes —
 * and far below anything that could hurt the process. The body is counted as
 * it arrives: `content-length` is only a claim, and a chunked request makes none.
 */
const MAX_SUBMISSION_BYTES = 64 * 1024;

const MESSAGES = {
  unknown: 'טופס לא מוכר.',
  crossOrigin: 'בקשה ממקור לא מורשה.',
  limited: 'נשלחו יותר מדי פניות מהמכשיר הזה. נסה שוב מאוחר יותר או התקשר.',
  tooLarge: 'הפנייה ארוכה מדי. קצר את הטקסט ונסה שוב.',
  malformed: 'הבקשה אינה תקינה.',
  failed: 'לא הצלחנו לשמור את הפנייה. נסה שוב, או צור קשר בטלפון.',
} as const;

const NO_STORE = { 'cache-control': 'no-store' };

const retryAfter = (ms: number) => ({ 'retry-after': String(Math.ceil(ms / 1000)) });

const API_PATH = /^\/api(?:\/|$)/i;

/** True when a resolved path names an API address, however it is spelled. */
function isApiPath(resolved: string): boolean {
  const pathname = resolved.split(/[?#]/)[0]!;
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch { /* the encoded form is checked as it is */ }
  return API_PATH.test(pathname) || API_PATH.test(decoded);
}

/** Whether the caller wants a page back — a browser posting a form — or JSON. */
function wantsPage(req: NextRequest): boolean {
  if (!isFormBody(req)) return false;
  const accept = req.headers.get('accept') ?? '';
  return !/application\/json/i.test(accept) || /text\/html/i.test(accept);
}

/**
 * A page for the two answers that cannot go back to the form: a form that does
 * not exist, and a post from another site. Plain HTML, nothing inline, so the
 * site's CSP has nothing to refuse.
 */
function plainPage(status: number, title: string, text: string): NextResponse {
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">`
    + `<title>${escapeHtml(title)}</title></head><body><main><h1>${escapeHtml(title)}</h1>`
    + `<p>${escapeHtml(text)}</p><p><a href="/">חזרה לדף הבית</a></p></main></body></html>`;
  return new NextResponse(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE } });
}

/**
 * The page to go back to: the one the form named, else the one the browser
 * came from, else the home page. Always a path on this site, without its query
 * or fragment, and never an API address.
 *
 * Judged on the path the browser will actually request – dot segments
 * resolved, as `localRedirectPath` writes it into the header, and
 * percent-decoded – not on the text that was posted: `/./api/…`,
 * `/x/../api/…` and `/%61pi/…` read as pages but are API addresses.
 */
function returnPath(named: string | undefined, referer: string | null): string {
  let fromReferer = '';
  try {
    fromReferer = referer ? new URL(referer).pathname : '';
  } catch { /* not a URL */ }
  for (const candidate of [named, fromReferer]) {
    const path = (candidate ?? '').split(/[?#]/)[0]!;
    if (!safeRedirectPath(path)) continue;
    const resolved = localRedirectPath(path);
    if (isApiPath(resolved)) continue;
    return resolved;
  }
  return '/';
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const page = wantsPage(req);
  const form = getForm(key);
  if (!form) {
    return page
      ? plainPage(404, 'הטופס לא נמצא', 'הטופס הזה כבר לא קיים באתר. אפשר ליצור קשר בטלפון או במייל שמופיעים באתר.')
      : NextResponse.json({ ok: false, message: MESSAGES.unknown }, { status: 404 });
  }

  if (!(await isSameOrigin())) {
    const ipHash = await clientIpHash();
    await recordSecurityEvent('form.cross_origin', key, ipHash);
    return page
      ? plainPage(403, 'הבקשה נחסמה', 'הטופס נשלח מאתר אחר, ולכן לא התקבל. אפשר למלא אותו שוב באתר עצמו.')
      : NextResponse.json({ ok: false, message: MESSAGES.crossOrigin }, { status: 403 });
  }

  const ipHash = await clientIpHash();
  const wideNetwork = await clientWideNetworkHash();
  const network = ipHash ?? 'anon';
  // The per-post ceiling. When the limiter itself cannot be reached (the admin
  // database is down) the request goes on: the submission then fails on the
  // same database and is answered with the message that says so, instead of a
  // bare 500 that loses what a visitor without JavaScript typed.
  const limited = await rateLimit({ key: rlKey('form-post', key, network), ...(ipHash ? RATE_LIMITS.formPost : RATE_LIMITS.formPostShared) })
    .catch((error: unknown) => {
      console.error('[form] rate limit unavailable:', errorSummary(error));
      return { ok: true, remaining: 0, retryAfterMs: 0 };
    });
  // Counted only for a submission that passed validation (`submitForm`): per
  // network, and per IPv6 /48 beside it.
  const admit = async () => {
    const own = await rateLimit({ key: rlKey('form', key, network), ...(ipHash ? RATE_LIMITS.publicForm : RATE_LIMITS.publicFormShared) });
    if (!own.ok || !wideNetwork) return own;
    return rateLimit({ key: rlKey('form-wide', key, wideNetwork), ...RATE_LIMITS.publicFormWide });
  };
  if (page) return answerBrowser(req, form, ipHash, limited, admit);

  if (!limited.ok) {
    return NextResponse.json({ ok: false, message: MESSAGES.limited }, { status: 429, headers: retryAfter(limited.retryAfterMs) });
  }

  let body: Record<string, unknown> | null = null;
  let posted: Pick<PostedForm, 'values' | 'meta' | 'honeypot'> | null = null;
  try {
    if (isFormBody(req)) {
      const data = await readFormData(req, MAX_SUBMISSION_BYTES);
      if (data) posted = readFormPost(form, data);
    } else {
      body = await readJsonObject(req, MAX_SUBMISSION_BYTES);
      if (body) posted = readSubmission(body);
    }
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json({ ok: false, message: MESSAGES.tooLarge }, { status: 413 });
    }
  }
  if (!posted) return NextResponse.json({ ok: false, message: MESSAGES.malformed }, { status: 400 });

  try {
    const { values, meta, honeypot } = posted;
    const result = await submitForm(key, values, meta, { ipHash, honeypotValue: honeypot, via: isFormBody(req) ? 'form' : 'script', admit });
    if (result.limited) {
      return NextResponse.json({ ok: false, message: MESSAGES.limited }, { status: 429, headers: retryAfter(result.limited.retryAfterMs) });
    }
    const cookie = req.headers.get('cookie');
    if (!result.ok) {
      return clearFormResult(NextResponse.json({ ok: false, errors: result.errors, message: result.message }, { status: 422 }), key, cookie);
    }
    // A quarantined submission is answered exactly like a good one: telling a
    // spammer they were classified as spam only helps them iterate.
    return clearFormResult(NextResponse.json({ ok: true }), key, cookie);
  } catch (error) {
    console.error('[form] submission failed:', errorSummary(error));
    return NextResponse.json({ ok: false, message: MESSAGES.failed }, { status: 500 });
  }
}

/**
 * A form the browser posted itself. Every outcome is the same 303 back to the
 * form, with the outcome sealed beside it: the visitor always lands on the
 * page they were on, never on JSON and never on an error screen, and keeps
 * what they typed whenever the server has it.
 */
async function answerBrowser(
  req: NextRequest,
  form: FormDefinition,
  ipHash: string | null,
  limited: { ok: boolean; retryAfterMs: number },
  admit: () => Promise<{ ok: boolean; retryAfterMs: number }>,
): Promise<NextResponse> {
  let posted: PostedForm | null = null;
  let tooLarge = false;
  try {
    const data = await readFormData(req, MAX_SUBMISSION_BYTES);
    if (data) posted = readFormPost(form, data);
  } catch (error) {
    if (error instanceof BodyTooLargeError) tooLarge = true;
  }

  const back = returnPath(posted?.returnTo, req.headers.get('referer'));
  const typed = (posted?.values ?? {}) as Extract<FormResult, { values: unknown }>['values'];
  const answer = (result: FormResult, headers: Record<string, string> = {}) => attachFormResult(
    localRedirect(`${back}#${formResultAnchor(form.key, result.status === 'sent')}`, { status: 303, headers: { ...NO_STORE, ...headers } }),
    form.key, back, result,
  );
  const failed = (message: string, headers?: Record<string, string>) =>
    answer({ status: 'failed', message, errors: {}, values: typed }, headers);

  if (!limited.ok) return failed(MESSAGES.limited, retryAfter(limited.retryAfterMs));
  if (tooLarge) return answer({ status: 'failed', message: MESSAGES.tooLarge, errors: {}, values: {} });
  if (!posted) return failed(MESSAGES.malformed);

  try {
    const result = await submitForm(form.key, posted.values, posted.meta, { ipHash, honeypotValue: posted.honeypot, via: 'form', admit });
    if (result.limited) return failed(MESSAGES.limited, retryAfter(result.limited.retryAfterMs));
    if (!result.ok) {
      return answer({ status: 'invalid', message: result.message ?? 'חלק מהשדות אינם תקינים.', errors: result.errors ?? {}, values: typed });
    }
    // Spam is answered like a good submission here too.
    return answer({ status: 'sent' });
  } catch (error) {
    console.error('[form] submission failed:', errorSummary(error));
    return failed(MESSAGES.failed);
  }
}
