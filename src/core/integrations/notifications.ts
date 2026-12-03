import 'server-only';
import { and, eq, inArray, lt, lte } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import { notifications, submissions, type SubmissionRow } from '@core/db/schema/admin';
import { env } from '@core/env';
import { escapeHtml } from '@core/security/sanitize';
import { getSiteSettings } from '@core/content/settings';
import { cutoff, RETENTION } from '@core/util/retention';
import { getForm } from '@core/forms/registry';
import { presentSubmission, REMOVED_FIELD_NOTE, type PresentedField } from '@core/forms/present';
import type { FormDefinition } from '@core/forms/types';
import { notificationRecipient, readMailRefusal } from './email-recipients';

/**
 * Notification outbox.
 *
 * A submission is stored before anything is sent. Delivery is attempted
 * immediately, then retried with a backoff by the scheduled job, so a mail
 * outage delays a notification instead of losing an enquiry.
 *
 * Mail goes through an HTTP API (Resend-compatible). No SMTP connection is
 * held open, which suits a serverless deployment, and the API key never leaves
 * the server.
 */

const BACKOFF_SECONDS = [0, 60, 300, 1800, 7200, 21600];
const MAX_ATTEMPTS = BACKOFF_SECONDS.length;
/** How long one sender holds a notification: far beyond one attempt's timeout. */
const CLAIM_MS = 120_000;
const SEND_TIMEOUT_MS = 10_000;
/**
 * A 429 — the mail service's rate limit or its sending quota, often a quota
 * several sites share — says nothing about the e-mail itself. For this long
 * after the enquiry it is not counted towards giving up: the notification
 * waits and is tried again, at least THROTTLE_MIN_WAIT_MS later, or when the
 * service's Retry-After says, at most THROTTLE_MAX_WAIT_MS. A daily quota is
 * back within a day, so three days cover a weekend's backlog; after that a 429
 * counts like any other failure.
 */
const THROTTLE_GRACE_MS = 72 * 3600_000;
const THROTTLE_MIN_WAIT_MS = 60_000;
const THROTTLE_QUOTA_WAIT_MS = 3600_000;
const THROTTLE_MAX_WAIT_MS = 6 * 3600_000;

/**
 * Send what is due. Each notification is claimed before it is sent — its next
 * attempt moved past the claim, on the condition that nobody has touched it
 * since it was read — so two enquiries arriving together, each draining the
 * outbox, and the scheduled job running at the same moment never send one
 * e-mail twice. `deadline` (epoch ms) stops the loop before an attempt would
 * start after it; what is left is sent next time.
 */
export async function drainNotifications(limit = 20, options: { deadline?: number } = {}): Promise<{ sent: number; failed: number; skipped: number; deferred: number }> {
  await ensureAdminSchema();
  const now = new Date();
  const due = await adminDb().select().from(notifications)
    .where(and(inArray(notifications.status, ['pending', 'failed']), lte(notifications.nextAttemptAt, now)))
    .orderBy(notifications.nextAttemptAt)
    .limit(limit);

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let deferred = 0;
  // After a 429 every other e-mail in this run would get the same answer: the
  // rest wait for the next run, untouched.
  let throttled = false;
  for (const row of due) {
    if (throttled || (options.deadline && Date.now() >= options.deadline)) {
      deferred += 1;
      continue;
    }
    const claimed = await adminDb().update(notifications)
      .set({ nextAttemptAt: new Date(Date.now() + CLAIM_MS) })
      .where(and(
        eq(notifications.id, row.id),
        eq(notifications.attempts, row.attempts),
        inArray(notifications.status, ['pending', 'failed']),
        lte(notifications.nextAttemptAt, now),
      ));
    if (Number(claimed.rowsAffected ?? 0) !== 1) continue;

    const result = row.channel === 'email'
      ? await sendSubmissionEmail(row.subjectId)
      // Retrying a channel this build cannot deliver will never succeed.
      : { ok: false, error: 'unsupported channel', skip: true };

    // Running without a mail service is a documented, supported deployment:
    // enquiries are stored and visible in the inbox, and only the e-mail is
    // skipped. Retrying it six times and then parking it as "failed" would put
    // a permanent red count on the System screen for a site that is working
    // exactly as configured — and bury the real failures among the noise. The
    // System screen already says, once, that e-mail is not set up.
    if (!result.ok && result.skip) {
      skipped += 1;
      await adminDb().update(notifications)
        .set({ status: 'skipped', lastError: (result.error ?? '').slice(0, 300) })
        .where(eq(notifications.id, row.id));
      continue;
    }

    if (!result.ok && result.throttled && Date.now() - row.createdAt.getTime() < THROTTLE_GRACE_MS) {
      throttled = true;
      failed += 1;
      const quota = /quota/.test(result.error ?? '');
      const wait = result.retryAfterSeconds !== undefined
        ? result.retryAfterSeconds * 1000
        : quota ? THROTTLE_QUOTA_WAIT_MS : THROTTLE_MIN_WAIT_MS;
      await adminDb().update(notifications).set({
        status: 'pending',
        lastError: (result.error ?? '').slice(0, 300),
        nextAttemptAt: new Date(Date.now() + Math.min(Math.max(wait, THROTTLE_MIN_WAIT_MS), THROTTLE_MAX_WAIT_MS)),
      }).where(eq(notifications.id, row.id));
      continue;
    }

    const attempts = row.attempts + 1;
    if (result.ok) {
      sent += 1;
      await adminDb().update(notifications)
        .set({ status: 'sent', attempts, sentAt: new Date(), lastError: '' })
        .where(eq(notifications.id, row.id));
    } else {
      failed += 1;
      const exhausted = attempts >= MAX_ATTEMPTS;
      await adminDb().update(notifications).set({
        status: exhausted ? 'failed' : 'pending',
        attempts,
        lastError: (result.error ?? '').slice(0, 300),
        nextAttemptAt: new Date(Date.now() + BACKOFF_SECONDS[Math.min(attempts, BACKOFF_SECONDS.length - 1)]! * 1000),
      }).where(eq(notifications.id, row.id));
    }
  }
  return { sent, failed, skipped, deferred };
}

/**
 * `skip` marks a non-delivery that is a configuration choice, not a fault.
 * `throttled` marks a 429 from the mail service (`./email-recipients`).
 */
type SendResult = { ok: boolean; error?: string; skip?: boolean; throttled?: boolean; retryAfterSeconds?: number };

async function sendSubmissionEmail(submissionId: string): Promise<SendResult> {
  if (!env.emailConfigured) return { ok: false, error: 'email not configured', skip: true };

  const settings = await getSiteSettings();
  const recipient = notificationRecipient(settings.contact, { overrideTo: env.EMAIL_OVERRIDE_TO, defaultTo: env.EMAIL_DEFAULT_TO });
  if (!recipient) return { ok: false, error: 'no recipient configured' };
  const to = recipient.to;

  await ensureAdminSchema();
  const rows = await adminDb().select().from(submissions).where(eq(submissions.id, submissionId)).limit(1);
  const row = rows[0];
  if (!row) return { ok: false, error: 'submission not found' };

  // Built at send time, from the form as it is now: a retry hours later shows
  // the labels the owner sees in the inbox at that moment.
  const form = getForm(row.formKey);
  const message = {
    content: submissionEmail(row, form, {
      siteUrl: env.SITE_URL,
      language: settings.locale?.language,
      direction: settings.locale?.direction,
    }),
    replyTo: replyAddress(row, form),
  };

  try {
    const response = await fetch(env.EMAIL_API_URL!, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.EMAIL_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], ...(message.replyTo ? { reply_to: message.replyTo } : {}), ...message.content }),
      // A mail service that never answers must not hold the scheduled run past its host's limit.
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!response.ok) {
      // The body is read for the error's name only, and never stored.
      const body = await response.text().catch(() => '');
      const refusal = readMailRefusal(response.status, body, response.headers.get('retry-after'));
      return { ok: false, error: refusal.error, throttled: refusal.throttled, retryAfterSeconds: refusal.retryAfterSeconds };
    }
    return { ok: true };
  } catch (error) {
    // The reason is stored and shown in the admin: never with a credential
    // an address may carry (`https://user:password@…`).
    return { ok: false, error: String((error as Error).message ?? error).replace(/\/\/[^/\s@]*@/g, '//***@') };
  }
}

export interface SubmissionEmailOptions {
  siteUrl: string;
  /** Site Settings → locale. Hebrew and right-to-left by default. */
  language?: string;
  direction?: string;
}

type EmailRow = Pick<SubmissionRow, 'id' | 'formKey' | 'data' | 'displayName' | 'contact' | 'consentMarketing'>;

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

/**
 * The visitor's own address, so the owner can answer with "Reply": the first
 * e-mail field the form has that holds a well-formed address. Never anything
 * that could add a header or a second recipient.
 */
export function replyAddress(row: Pick<SubmissionRow, 'data'>, form: FormDefinition | undefined): string | undefined {
  if (!form) return undefined;
  let data: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.data) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
  for (const field of form.fields) {
    if (field.kind !== 'email') continue;
    const value = data[field.name];
    if (typeof value === 'string' && value.length <= 254 && EMAIL.test(value.trim())) return value.trim();
  }
  return undefined;
}

/**
 * One line of a subject: no line breaks, no control characters (C0 and C1),
 * and no bidi embedding, override or isolate, which would let a visitor's name
 * make the rest of the subject read as something else.
 */
function subjectText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The notification for one submission: subject, HTML and a plain-text copy.
 *
 * Every field appears under the label the form gives it, with its value as a
 * person reads it — "כן", the chosen options' names, the number with its unit,
 * the date as a date (`@core/forms/present`). A field the form no longer has
 * still appears, under its stored name, marked as removed: nothing the visitor
 * sent is left out of the e-mail. Every value and label is escaped; line
 * breaks in a long answer are kept as line breaks and nothing else is
 * interpreted.
 */
export function submissionEmail(row: EmailRow, form: FormDefinition | undefined, options: SubmissionEmailOptions): { subject: string; html: string; text: string } {
  let data: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.data) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch { /* still worth sending the metadata */ }

  const language = options.language || 'he-IL';
  const lang = language.split('-')[0] || 'he';
  const dir = options.direction === 'ltr' ? 'ltr' : 'rtl';
  const align = dir === 'rtl' ? 'right' : 'left';
  const fields = presentSubmission(form, data, { locale: language }).filter((field) => !field.empty);
  const name = row.displayName || 'ללא שם';
  const link = `${options.siteUrl.replace(/\/$/, '')}/admin/inbox/${encodeURIComponent(row.id)}`;
  const label = (field: PresentedField) => (field.removed ? `${field.label} (${REMOVED_FIELD_NOTE})` : field.label);
  const extras = [
    ...(row.consentMarketing ? [['אישור דיוור', 'כן']] : []),
  ] as Array<[string, string]>;

  const cell = 'padding:6px 12px;vertical-align:top';
  const lines = fields
    .map((field) => `<tr><th align="${align}" style="${cell};color:#555;font-weight:600">${escapeHtml(label(field))}</th>`
      + `<td style="${cell}">${field.lines.map((line) => escapeHtml(line)).join('<br>')}</td></tr>`)
    .join('');

  const html = `<!doctype html><html dir="${dir}" lang="${escapeHtml(lang)}"><body style="font-family:Arial,sans-serif;background:#f6f7f9;padding:24px">
  <div style="max-width:560px;margin:auto;background:#fff;border-radius:10px;padding:24px">
    <h1 style="font-size:18px;margin:0 0 4px">פנייה חדשה מהאתר</h1>
    <p style="margin:0 0 16px;color:#666;font-size:13px">${escapeHtml(name)} · ${escapeHtml(row.contact || '')}${form ? ` · ${escapeHtml(form.label)}` : ''}</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px">${lines}</table>
    ${extras.map(([key, value]) => `<p style="margin-top:12px;color:#888;font-size:12px">${escapeHtml(key)}: ${escapeHtml(value)}</p>`).join('')}
    <p style="margin-top:20px"><a href="${escapeHtml(link)}" style="color:#325b92">פתיחת הפנייה בממשק הניהול</a></p>
  </div></body></html>`;

  const text = [
    'פנייה חדשה מהאתר',
    [name, row.contact, form?.label].filter(Boolean).join(' · '),
    '',
    ...fields.map((field) => (field.lines.length > 1 ? `${label(field)}:\n${field.lines.map((line) => `  ${line}`).join('\n')}` : `${label(field)}: ${field.text}`)),
    ...(extras.length ? ['', ...extras.map(([key, value]) => `${key}: ${value}`)] : []),
    '',
    `פתיחת הפנייה בממשק הניהול: ${link}`,
  ].join('\n');

  return { subject: subjectText(`פנייה חדשה מהאתר – ${name}`), html, text };
}

export interface NotificationStatus {
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  attempts: number;
  /** The kind of the last failure, without the message body. */
  lastError: string;
  nextAttemptAt: string | null;
  sentAt: string | null;
}

/**
 * Where the e-mail about one enquiry stands, for the inbox: sent, waiting for
 * its next retry, given up on, or skipped because no mail service is set up.
 * `null` when no e-mail was queued (spam, or a form that does not notify).
 */
export async function notificationStatus(submissionId: string): Promise<NotificationStatus | null> {
  await ensureAdminSchema();
  const [row] = await adminDb().select().from(notifications)
    .where(and(eq(notifications.subjectType, 'submission'), eq(notifications.subjectId, submissionId), eq(notifications.channel, 'email')))
    .limit(1);
  if (!row) return null;
  return {
    status: row.status as NotificationStatus['status'],
    attempts: row.attempts,
    lastError: row.lastError,
    nextAttemptAt: row.status === 'pending' || row.status === 'failed' ? row.nextAttemptAt.toISOString() : null,
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
  };
}

/** Pending/failed counts for the admin System screen. */
export async function notificationBacklog(): Promise<{ pending: number; failed: number }> {
  await ensureAdminSchema();
  const rows = await adminDb().select().from(notifications).where(inArray(notifications.status, ['pending', 'failed']));
  return {
    pending: rows.filter((r) => r.status === 'pending').length,
    failed: rows.filter((r) => r.status === 'failed').length,
  };
}

/**
 * Notification receipts past the retention window. Anything that old was sent,
 * skipped or given up on long ago; a pending row cannot be that old, since the
 * last retry is hours after the first.
 */
export async function purgeNotifications(days: number = RETENTION.notificationDays): Promise<number> {
  await ensureAdminSchema();
  const result = await adminDb().delete(notifications).where(lt(notifications.createdAt, cutoff(days)));
  return Number(result.rowsAffected ?? 0);
}
