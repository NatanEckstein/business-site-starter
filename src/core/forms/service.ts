import 'server-only';
import { and, desc, eq, inArray, isNotNull, isNull, like, lt, or, sql, type SQL } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import { newId, safeEqual, sha256, signFor } from '@core/security/crypto';
import { toPlainText } from '@core/security/sanitize';
import { writeAudit } from '@core/util/audit';
import { ContentError, type Actor } from '@core/content/entries';
import { requireForm } from './registry';
import { formErrors, formSchema } from './schema';
import { formatFieldValue } from './present';
import { CONSENT_ERROR_KEY, type FormDefinition, type PostedSubmission, type SubmissionMeta } from './types';

export type { PostedSubmission } from './types';

/**
 * FORM SUBMISSIONS.
 *
 * Priority order on the public path: never lose a genuine enquiry. The
 * submission is validated and persisted first; notifications are queued in an
 * outbox afterwards, so a mail outage can never cost the business a lead.
 *
 * Spam defences are layered and cheap — a honeypot, a signed render timestamp,
 * a link-count heuristic and two per-network rate limits — with no third-party
 * captcha and no tracking of the visitor.
 */

const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

/** How long a rendered form stays answerable without counting as stale. */
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Issued when the form is rendered; proves the form was actually displayed,
 * and when. Signed under a key used for nothing else (`signFor('form-token')`):
 * anyone can obtain one by opening a page, so it must never be worth anything
 * but this. `now` is for tests that need a token issued in the past.
 */
export function issueFormToken(formKey: string, now = Date.now()): string {
  const ts = now.toString(36);
  return `${ts}.${signFor('form-token', `${formKey}:${ts}`)}`;
}

/**
 * Why a token does not vouch for a submission:
 *
 *   missing-token, malformed-token, bad-signature
 *                  the form was never rendered by this site, or the token was
 *                  altered. No visitor's browser sends that, so it is spam.
 *   too-fast       rendered, but sent faster than a person fills a form.
 *   expired        rendered more than six hours ago: a tab left open.
 *
 * The last two are a visitor's own browser, so they only add to the score.
 */
export type FormTokenProblem = 'missing-token' | 'malformed-token' | 'bad-signature' | 'too-fast' | 'expired';

/** What each problem adds to the spam score. 100 or more is quarantined. */
export const TOKEN_SPAM_SCORE: Record<FormTokenProblem, number> = {
  'missing-token': 100,
  'malformed-token': 100,
  'bad-signature': 100,
  'too-fast': 60,
  expired: 40,
};

const TOKEN_TIME = /^[0-9a-z]{1,12}$/;

export function verifyFormToken(token: string | undefined, formKey: string, minSeconds: number, now = Date.now()): { ok: boolean; reason?: FormTokenProblem } {
  if (!token) return { ok: false, reason: 'missing-token' };
  const dot = token.indexOf('.');
  if (dot === -1) return { ok: false, reason: 'malformed-token' };
  const ts = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const issuedAt = Number.parseInt(ts, 36);
  if (!TOKEN_TIME.test(ts) || !Number.isFinite(issuedAt) || !signature) return { ok: false, reason: 'malformed-token' };
  if (!safeEqual(signature, signFor('form-token', `${formKey}:${ts}`))) return { ok: false, reason: 'bad-signature' };
  const age = now - issuedAt;
  if (age < minSeconds * 1000) return { ok: false, reason: 'too-fast' };
  if (age > TOKEN_TTL_MS) return { ok: false, reason: 'expired' };
  return { ok: true };
}

/**
 * Links typed into the form's free text. A field that asks for a web address
 * is answered with one, so it does not count against the visitor.
 */
function countLinks(form: FormDefinition, values: Record<string, unknown>): number {
  const text = form.fields
    .filter((field) => field.kind !== 'url')
    .map((field) => values[field.name])
    .filter((v) => typeof v === 'string')
    .join(' ');
  return (text.match(/https?:\/\//gi) ?? []).length;
}

/** A stored value as the one line the inbox list shows. */
function displayText(form: FormDefinition, name: string, data: Record<string, unknown>): string {
  return formatFieldValue(form.fields.find((field) => field.name === name), data[name]).text;
}

export interface SubmitResult {
  ok: boolean;
  id?: string;
  /** Present when validation failed, keyed by field name. */
  errors?: Record<string, string>;
  message?: string;
  /** True when the submission was accepted but classified as spam. */
  quarantined?: boolean;
  /** Refused by `SubmitContext.admit`: the network sent too many enquiries. Nothing was stored. */
  limited?: { retryAfterMs: number };
}

export interface SubmitContext {
  ipHash: string | null;
  honeypotValue?: string;
  /** How it arrived: JSON from the form's script, or a form the browser posted itself. */
  via?: 'script' | 'form';
  /**
   * Asked once a submission has passed validation and consent and is not a
   * repeat of one already stored – just before it is stored. Refusing it
   * stores nothing. This is where the per-network ceiling on enquiries is
   * counted, so a visitor correcting a typo is never counted against it.
   */
  admit?: () => Promise<{ ok: boolean; retryAfterMs: number }>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * What a public form posted, reduced to the types the service works with.
 *
 * The body is whatever the caller chose to send. A number where the form token
 * belongs, or an object where the landing page does, used to throw deep inside
 * `submitForm` and come back as a 500 — an answer a script should not be able
 * to provoke at will, and one that told it where the parsing stopped. Every
 * field is read for the type it must have; anything else is treated as absent.
 * A honeypot holding anything but an empty string counts as filled.
 */
export function readSubmission(body: Record<string, unknown>): PostedSubmission {
  const values = isPlainObject(body.values) ? body.values : {};
  const raw = isPlainObject(body.meta) ? body.meta : {};
  const text = (key: string): string | undefined => (typeof raw[key] === 'string' ? (raw[key] as string) : undefined);
  const honeypot = body.honeypot;
  return {
    values,
    meta: {
      consentRequired: raw.consentRequired === true,
      consentMarketing: raw.consentMarketing === true,
      formToken: text('formToken'),
      landingPage: text('landingPage'),
    },
    honeypot: typeof honeypot === 'string' ? honeypot : honeypot == null ? '' : 'filled',
  };
}


export async function submitForm(
  formKey: string,
  values: Record<string, unknown>,
  meta: SubmissionMeta,
  context: SubmitContext,
): Promise<SubmitResult> {
  const form = requireForm(formKey);
  const antiSpam = {
    honeypot: form.antiSpam?.honeypot !== false,
    minSeconds: form.antiSpam?.minSeconds ?? 3,
    maxLinks: form.antiSpam?.maxLinks ?? 3,
  };

  const parsed = formSchema(form).safeParse(values);
  if (!parsed.success) {
    return { ok: false, errors: formErrors(parsed.error), message: 'חלק מהשדות אינם תקינים.' };
  }
  const data = parsed.data;

  // A form that declares required consent means it: the checkbox in the browser
  // is how a person gives it, not how it is enforced. Storing a lead that was
  // posted straight at this endpoint, with the consent record saying "yes"
  // because nobody checked, is exactly the record that must not exist.
  if (form.consent && meta.consentRequired !== true) {
    return {
      ok: false,
      errors: { [CONSENT_ERROR_KEY]: 'כדי שנוכל לחזור אליך, צריך לאשר את השורה הזו.' },
      message: 'נדרש אישור כדי לשלוח את הפנייה.',
    };
  }

  // ── Spam scoring. A high score is stored, not silently dropped: a false
  //    positive is still visible to the owner in the "spam" tab.
  let spamScore = 0;
  if (antiSpam.honeypot && (context.honeypotValue ?? '').trim() !== '') spamScore += 100;
  // A token this site never issued (absent, malformed or forged) is spam on its
  // own: a visitor's browser always sends the one the page rendered. A stale or
  // hurried one only adds to the score.
  const tokenCheck = verifyFormToken(meta.formToken, formKey, antiSpam.minSeconds);
  if (!tokenCheck.ok) spamScore += TOKEN_SPAM_SCORE[tokenCheck.reason ?? 'malformed-token'];
  const links = countLinks(form, data);
  if (links > antiSpam.maxLinks) spamScore += 50;

  await ensureAdminSchema();

  // The name the inbox lists and titles the enquiry with: without control
  // characters or bidi overrides, which could make it read as something else.
  // The values themselves are kept as they were sent.
  const displayName = toPlainText(displayText(form, form.displayNameField ?? 'name', data), 120)
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
  const contact = (form.contactFields ?? ['email', 'phone'])
    .map((name) => displayText(form, name, data).trim())
    .filter(Boolean)
    .join(' · ')
    .slice(0, 200);

  const dedupeHash = sha256(`${formKey}:${displayName}:${contact}:${JSON.stringify(data)}`);
  // Only a copy the owner will see counts: a visitor whose first attempt was
  // quarantined (a password manager filled the trap field) or who sends again
  // after the owner deleted it is stored again, not told "already received".
  // Spam is still folded into earlier spam.
  const isSpam = spamScore >= 100;
  const recent = await adminDb()
    .select({ id: admin.submissions.id, createdAt: admin.submissions.createdAt })
    .from(admin.submissions)
    .where(and(
      eq(admin.submissions.dedupeHash, dedupeHash),
      isNull(admin.submissions.deletedAt),
      isSpam ? undefined : sql`${admin.submissions.status} <> 'spam'`,
    ))
    .orderBy(desc(admin.submissions.createdAt))
    .limit(1);
  const duplicate = recent[0];
  if (duplicate && Date.now() - duplicate.createdAt.getTime() < DEDUPE_WINDOW_MS) {
    // A double-click is not an error for the visitor.
    return { ok: true, id: duplicate.id, message: 'הפנייה כבר התקבלה.' };
  }

  if (context.admit) {
    const admitted = await context.admit();
    if (!admitted.ok) return { ok: false, limited: { retryAfterMs: admitted.retryAfterMs } };
  }

  const now = new Date();
  const id = newId('sub');
  // Stored before anything else happens: the notification outbox comes after,
  // so a mail outage cannot cost the business the enquiry.
  await adminDb().insert(admin.submissions).values({
    id,
    formKey,
    data: JSON.stringify(data),
    status: isSpam ? 'spam' : 'new',
    displayName,
    contact,
    landingPage: cleanPagePath(meta.landingPage),
    submittedVia: context.via ?? '',
    consentMarketing: Boolean(meta.consentMarketing),
    ipHash: context.ipHash,
    dedupeHash,
    spamScore,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  });

  if (spamScore < 100) await queueNotifications(form, id);

  return { ok: true, id, quarantined: spamScore >= 100 };
}

/**
 * The page the form was sent from, as the browser reported it. Kept only when
 * it is a plain path on this site; anything else is dropped, never repaired.
 */
export function cleanPagePath(value: unknown): string {
  if (typeof value !== 'string') return '';
  const path = value.trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.length > 300) return '';
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return '';
  return path.split('#')[0]!.split('?')[0]!;
}

async function queueNotifications(form: FormDefinition, submissionId: string): Promise<void> {
  if (form.notify?.email === false) return;
  const now = new Date();
  await adminDb().insert(admin.notifications).values({
    id: newId('ntf'),
    subjectType: 'submission',
    subjectId: submissionId,
    channel: 'email',
    status: 'pending',
    attempts: 0,
    lastError: '',
    nextAttemptAt: now,
    createdAt: now,
    sentAt: null,
  });
  // Deliver right after the answer is sent; the outbox is the safety net, not
  // the primary path. `after()` keeps a serverless function alive for it;
  // outside a request (a script, a test) it is simply started.
  const { drainNotifications } = await import('@core/integrations/notifications');
  const send = () => drainNotifications().then(() => undefined, () => undefined);
  try {
    const { after } = await import('next/server');
    after(send);
  } catch {
    void send();
  }
}

// ── Inbox (admin) ───────────────────────────────────────────────────────────

export interface SubmissionSummary {
  id: string;
  formKey: string;
  displayName: string;
  contact: string;
  status: admin.SubmissionRow['status'];
  createdAt: string;
  spamScore: number;
}

export interface SubmissionDetail extends SubmissionSummary {
  data: Record<string, unknown>;
  /** The page the form was sent from, or '' when not known. */
  landingPage: string;
  /** 'script', or 'form' when the browser posted it without JavaScript. */
  submittedVia: string;
  consentMarketing: boolean;
  notes: Array<{ id: string; note: string; authorEmail: string; createdAt: string }>;
}

function toSummary(row: admin.SubmissionRow): SubmissionSummary {
  return {
    id: row.id, formKey: row.formKey, displayName: row.displayName, contact: row.contact,
    status: row.status,
    createdAt: row.createdAt.toISOString(), spamScore: row.spamScore,
  };
}

export async function listSubmissions(params: {
  status?: string; formKey?: string; search?: string; limit?: number; offset?: number;
} = {}): Promise<{ submissions: SubmissionSummary[]; total: number; counts: Record<string, number> }> {
  await ensureAdminSchema();
  const conditions: SQL[] = [isNull(admin.submissions.deletedAt)];
  if (params.status && params.status !== 'all') conditions.push(eq(admin.submissions.status, params.status as 'new'));
  if (params.formKey) conditions.push(eq(admin.submissions.formKey, params.formKey));
  if (params.search?.trim()) {
    const term = `%${params.search.trim().replace(/[%_]/g, '')}%`;
    const clause = or(like(admin.submissions.displayName, term), like(admin.submissions.contact, term), like(admin.submissions.data, term));
    if (clause) conditions.push(clause);
  }
  const where = and(...conditions);

  const rows = await adminDb().select().from(admin.submissions).where(where)
    .orderBy(desc(admin.submissions.createdAt))
    .limit(Math.min(params.limit ?? 50, 200)).offset(params.offset ?? 0);
  const [countRow] = await adminDb().select({ c: sql<number>`count(*)` }).from(admin.submissions).where(where);

  const statusRows = await adminDb()
    .select({ status: admin.submissions.status, c: sql<number>`count(*)` })
    .from(admin.submissions)
    .where(isNull(admin.submissions.deletedAt))
    .groupBy(admin.submissions.status);
  const counts = Object.fromEntries(statusRows.map((r) => [r.status, Number(r.c)]));

  return { submissions: rows.map(toSummary), total: Number(countRow?.c ?? 0), counts };
}

export async function getSubmission(id: string): Promise<SubmissionDetail | null> {
  await ensureAdminSchema();
  const rows = await adminDb().select().from(admin.submissions)
    .where(and(eq(admin.submissions.id, id), isNull(admin.submissions.deletedAt))).limit(1);
  const row = rows[0];
  if (!row) return null;
  const notes = await adminDb().select().from(admin.submissionNotes)
    .where(eq(admin.submissionNotes.submissionId, id))
    .orderBy(desc(admin.submissionNotes.createdAt));
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(row.data) as Record<string, unknown>;
  } catch { /* corrupt payload still shows its metadata */ }

  return {
    ...toSummary(row),
    data,
    landingPage: row.landingPage, submittedVia: row.submittedVia,
    consentMarketing: row.consentMarketing,
    notes: notes.map((n) => ({ id: n.id, note: n.note, authorEmail: n.authorEmail, createdAt: n.createdAt.toISOString() })),
  };
}

const STATUSES = ['new', 'in_progress', 'done', 'irrelevant', 'spam'] as const;

export async function setSubmissionStatus(id: string, status: string, actor: Actor): Promise<void> {
  if (!(STATUSES as readonly string[]).includes(status)) throw new ContentError('סטטוס לא מוכר.', 400, 'invalid_status');
  await ensureAdminSchema();
  await adminDb().update(admin.submissions)
    .set({ status: status as (typeof STATUSES)[number], updatedAt: new Date() })
    .where(eq(admin.submissions.id, id));
  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'submission.status',
    entityType: 'submission', entityId: id, changes: { status }, ipHash: actor.ipHash,
  });
}

export async function addSubmissionNote(id: string, note: string, actor: Actor): Promise<void> {
  await ensureAdminSchema();
  await adminDb().insert(admin.submissionNotes).values({
    id: newId('nte'), submissionId: id, note: note.slice(0, 2000),
    authorEmail: actor.id, createdAt: new Date(),
  });
  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'submission.note',
    entityType: 'submission', entityId: id, ipHash: actor.ipHash,
  });
}

export async function deleteSubmission(id: string, actor: Actor): Promise<void> {
  await ensureAdminSchema();
  await adminDb().update(admin.submissions).set({ deletedAt: new Date() }).where(eq(admin.submissions.id, id));
  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'submission.delete',
    entityType: 'submission', entityId: id, ipHash: actor.ipHash,
  });
}

export async function anonymizeSubmission(id: string, actor: Actor): Promise<void> {
  await ensureAdminSchema();
  const now = new Date();
  await adminDb().update(admin.submissions).set({
    data: '{}',
    displayName: 'פנייה אנונימית',
    contact: '',
    landingPage: '',
    consentMarketing: false,
    ipHash: null,
    dedupeHash: sha256(`anonymized:${id}:${now.toISOString()}`),
    updatedAt: now,
  }).where(eq(admin.submissions.id, id));
  await adminDb().delete(admin.submissionNotes).where(eq(admin.submissionNotes.submissionId, id));
  await writeAudit({
    actorType: actor.type, actorId: actor.id, action: 'submission.anonymize',
    entityType: 'submission', entityId: id, ipHash: actor.ipHash,
  });
}

/**
 * Permanently remove what the retention window says must go: a submission
 * deleted longer ago than the window, and one marked as spam longer ago than
 * the window. Spam is kept that long so a genuine enquiry misfiled as spam can
 * still be found — and no longer, because a spam submission can hold a real
 * person's details too.
 *
 * A submission takes its staff notes and its notification receipts with it: a
 * note about an enquiry is data about the person who sent it, and must not
 * outlive the enquiry.
 */
export async function purgeSubmissions(retentionDays: number): Promise<number> {
  await ensureAdminSchema();
  const db = adminDb();
  const t = admin.submissions;
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
  const expired = or(
    and(isNotNull(t.deletedAt), lt(t.deletedAt, cutoff)),
    and(eq(t.status, 'spam'), lt(t.updatedAt, cutoff)),
  )!;
  const doomed = db.select({ id: t.id }).from(t).where(expired);
  await db.delete(admin.submissionNotes).where(inArray(admin.submissionNotes.submissionId, doomed));
  await db.delete(admin.notifications)
    .where(and(eq(admin.notifications.subjectType, 'submission'), inArray(admin.notifications.subjectId, doomed)));
  const result = await db.delete(t).where(expired);
  return Number(result.rowsAffected ?? 0);
}
