import 'server-only';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { cookies, headers } from 'next/headers';
import type { NextResponse } from 'next/server';
import { openBytes, sealBytes } from '@core/security/crypto';
import { secureCookies } from '@core/auth/policy';
import { requireForm } from './registry';
import { issueFormToken } from './service';
import type { FormDefinition, FormResult } from './types';

/**
 * THE ANSWER TO A FORM POSTED WITHOUT JAVASCRIPT.
 *
 * A browser that sends the form itself gets a page back, not JSON. The route
 * answers with a redirect to the page the form was on (post/redirect/get, so
 * reloading does not send it again), and that page has to show what happened:
 * the thank-you panel, or each error beside its field with what the visitor
 * typed still in it.
 *
 * None of that may travel in the address — a URL is logged, cached, shared and
 * kept in history, and the visitor's name and phone have no business there.
 * It travels in a cookie instead:
 *
 *   • sealed with AES-256-GCM under a key used for nothing else, so the
 *     browser holds it but can neither read nor change it;
 *   • HttpOnly, SameSite=Lax, `__Host-` and Secure wherever the site is https;
 *   • short-lived — two minutes for "sent", ten for a form to fix — and shown
 *     only on the page it was made for, for the form it was made for;
 *   • cleared by the next submission of that form made with JavaScript.
 *
 * A cookie holds about 4 KB. The values are compressed first; when a very long
 * text still does not fit, the longest values are left out and the form says
 * which fields to type again, rather than failing to answer at all.
 */

const PURPOSE = 'form-result';
/** Below the 4096 bytes a browser keeps for a cookie, leaving room for its name and attributes. */
const MAX_SEALED_BYTES = 3800;
const TTL_SECONDS: Record<FormResult['status'], number> = { sent: 120, invalid: 600, failed: 600 };

interface Envelope {
  v: 1;
  /** Form key. */
  k: string;
  /** Page path the result belongs to. */
  p: string;
  /** Issued at, ms. */
  t: number;
  r: FormResult;
}

export function formResultCookieName(formKey: string): string {
  return `${secureCookies() ? '__Host-' : ''}form_result_${formKey}`;
}

function seal(envelope: Envelope): string {
  return sealBytes(deflateRawSync(Buffer.from(JSON.stringify(envelope), 'utf8')), PURPOSE);
}

function open(sealed: string): Envelope | null {
  const bytes = openBytes(sealed, PURPOSE);
  if (!bytes) return null;
  try {
    const value = JSON.parse(inflateRawSync(bytes, { maxOutputLength: 256 * 1024 }).toString('utf8')) as Envelope;
    return value && value.v === 1 && typeof value.k === 'string' && typeof value.p === 'string'
      && typeof value.t === 'number' && value.r && typeof value.r === 'object' ? value : null;
  } catch {
    return null;
  }
}

function samePath(a: string, b: string): boolean {
  const decode = (value: string) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  return decode(a) === decode(b);
}

/**
 * The sealed cookie value for a result. When it is too long, the longest typed
 * values are dropped one at a time and named in `dropped`.
 */
export function sealFormResult(formKey: string, path: string, result: FormResult): string {
  let current = result;
  for (;;) {
    const sealed = seal({ v: 1, k: formKey, p: path, t: Date.now(), r: current });
    if (sealed.length <= MAX_SEALED_BYTES || current.status === 'sent') return sealed;
    const entries = Object.entries(current.values);
    if (entries.length === 0) {
      // Only the errors are left; they are a line each, so this cannot grow
      // past the limit for a real form. Keep the message and nothing else.
      return seal({ v: 1, k: formKey, p: path, t: Date.now(), r: { ...current, errors: {}, values: {} } });
    }
    const [longest] = entries.sort((a, b) => JSON.stringify(b[1]).length - JSON.stringify(a[1]).length)[0]!;
    const { [longest]: _dropped, ...rest } = current.values;
    current = { ...current, values: rest, dropped: [...(current.dropped ?? []), longest] };
  }
}

/** Read back a sealed result. Exposed for tests; pages call `readFormResult`. */
export function openFormResult(sealed: string, formKey: string, path: string | null, now = Date.now()): FormResult | null {
  const envelope = open(sealed);
  if (!envelope || envelope.k !== formKey) return null;
  const status = envelope.r.status;
  if (!(status in TTL_SECONDS)) return null;
  const age = now - envelope.t;
  if (age < 0 || age > TTL_SECONDS[status] * 1000) return null;
  if (path !== null && !samePath(envelope.p, path)) return null;
  if (status === 'sent') return { status };
  const r = envelope.r as Extract<FormResult, { status: 'invalid' | 'failed' }>;
  return {
    status,
    message: typeof r.message === 'string' ? r.message : '',
    errors: r.errors && typeof r.errors === 'object' ? r.errors : {},
    values: r.values && typeof r.values === 'object' ? r.values : {},
    ...(Array.isArray(r.dropped) && r.dropped.length ? { dropped: r.dropped } : {}),
  };
}

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: secureCookies(),
  path: '/',
  maxAge,
});

/** Attach a result to the redirect that answers a form posted without JavaScript. */
export function attachFormResult(response: NextResponse, formKey: string, path: string, result: FormResult): NextResponse {
  response.cookies.set(formResultCookieName(formKey), sealFormResult(formKey, path, result), cookieOptions(TTL_SECONDS[result.status]));
  return response;
}

/** Forget a result once the form has been answered another way. */
export function clearFormResult(response: NextResponse, formKey: string, cookieHeader: string | null): NextResponse {
  const name = formResultCookieName(formKey);
  if (cookieHeader && cookieHeader.split(/;\s*/).some((pair) => pair.startsWith(`${name}=`))) {
    response.cookies.set(name, '', cookieOptions(0));
  }
  return response;
}

/** The result waiting for this form on the page being rendered, if any. */
export async function readFormResult(formKey: string): Promise<FormResult | null> {
  const sealed = (await cookies()).get(formResultCookieName(formKey))?.value;
  if (!sealed) return null;
  return openFormResult(sealed, formKey, (await headers()).get('x-pathname'));
}

/**
 * Everything a page passes to `<SiteForm>`: the definition, a fresh render
 * token, and the outcome of a submission this browser made without
 * JavaScript, when there is one to show.
 *
 *   <SiteForm {...await prepareForm('contact')} />
 */
export async function prepareForm(key: string): Promise<{ form: FormDefinition; formToken: string; result: FormResult | null }> {
  const form = requireForm(key);
  return { form, formToken: issueFormToken(form.key), result: await readFormResult(form.key) };
}
