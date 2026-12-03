/**
 * Who receives the e-mail about a new enquiry, and how a refusal of the mail
 * service is read. No I/O here: the outbox (`./notifications`) calls these.
 *
 * The recipient, in this order:
 *
 *   1. `EMAIL_OVERRIDE_TO` — every notification goes there, whatever Site
 *      Settings say. For a test environment (a preview) whose content may hold
 *      a real business's addresses: its e-mail must never reach them.
 *   2. Site Settings → contact → "מייל לקבלת פניות" (notificationEmail).
 *   3. Site Settings → contact → the public e-mail.
 *   4. `EMAIL_DEFAULT_TO` — until the owner sets an address in Site Settings,
 *      so a new site is not silent. The owner's own choice always wins.
 *
 * Both variables are optional; without them nothing changes.
 */

export type RecipientSource = 'override' | 'notification' | 'public' | 'default';

export interface NotificationRecipient {
  to: string;
  source: RecipientSource;
}

/** One address, with nothing that could add a header or a second recipient. */
export const EMAIL_ADDRESS = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

function address(value: string | undefined | null): string | undefined {
  const trimmed = (value ?? '').trim();
  return trimmed.length <= 254 && EMAIL_ADDRESS.test(trimmed) ? trimmed : undefined;
}

export function notificationRecipient(
  contact: { notificationEmail?: string | null; email?: string | null } | undefined,
  options: { overrideTo?: string; defaultTo?: string },
): NotificationRecipient | null {
  const override = address(options.overrideTo);
  if (override) return { to: override, source: 'override' };
  const notification = address(contact?.notificationEmail);
  if (notification) return { to: notification, source: 'notification' };
  const publicEmail = address(contact?.email);
  if (publicEmail) return { to: publicEmail, source: 'public' };
  const fallback = address(options.defaultTo);
  if (fallback) return { to: fallback, source: 'default' };
  return null;
}

/**
 * A refusal from the mail service, as the outbox stores and acts on it.
 *
 * `error` is what the inbox shows: the HTTP status and, when the service
 * names the error (Resend-compatible APIs answer `{"name": "…"}`), that name —
 * a code, never the message, which may echo what was sent.
 *
 * `throttled` is a 429: the service is over its rate limit or its sending
 * quota (`daily_quota_exceeded`, `monthly_quota_exceeded`), often a quota that
 * several sites share. Nothing is wrong with the e-mail itself, so the outbox
 * waits and tries again instead of counting it towards giving up.
 * `retryAfterSeconds` is the service's own Retry-After, when it gave one.
 */
export interface MailRefusal {
  error: string;
  throttled: boolean;
  retryAfterSeconds?: number;
}

const ERROR_NAME = /^[a-z][a-z0-9_]{0,59}$/;

export function readMailRefusal(status: number, body: string, retryAfter: string | null): MailRefusal {
  let name: string | undefined;
  try {
    const parsed = JSON.parse(body.slice(0, 4000)) as unknown;
    const candidate = parsed && typeof parsed === 'object' ? (parsed as { name?: unknown }).name : undefined;
    if (typeof candidate === 'string' && ERROR_NAME.test(candidate)) name = candidate;
  } catch { /* not JSON: the status alone */ }
  const refusal: MailRefusal = { error: name ? `HTTP ${status} ${name}` : `HTTP ${status}`, throttled: status === 429 };
  const seconds = retryAfter !== null && /^\d{1,7}$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : undefined;
  if (refusal.throttled && seconds !== undefined) refusal.retryAfterSeconds = seconds;
  return refusal;
}

/** A stored error that came from a 429, for the inbox and the System screen. */
export function isThrottledError(lastError: string): boolean {
  return /^HTTP 429(\s|$)/.test(lastError);
}

/** A 429 that names a sending quota, not a per-second rate limit. */
export function isQuotaError(lastError: string): boolean {
  return isThrottledError(lastError) && /quota/.test(lastError);
}
