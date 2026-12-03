import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { notifications as notificationsTable, submissions } from '@core/db/schema/admin';
import { env, resetEnvCache } from '@core/env';
import { newId } from '@core/security/crypto';
import { saveSettingsGroup } from '@core/content/settings';
import { SYSTEM_ACTOR } from '@core/content/entries';
import { requireForm } from '@core/forms/registry';
import { referenceForm } from '@core/forms/reference';
import { drainNotifications, notificationStatus, replyAddress, submissionEmail } from '@core/integrations/notifications';

/**
 * THE E-MAIL THE OWNER GETS.
 *
 * It is read by a person deciding whether to call back, so it says what the
 * form asked in the words the form used — "הנושא: בקשת הצעת מחיר", not
 * "topic: quote" — and it must never be a way to put markup in front of them.
 * It is also sent through an outbox: a failure is retried later, and the
 * retry builds the same e-mail.
 *
 * Its own file, because the outbox test configures a mail service for the
 * whole worker and must not share it with suites that send forms.
 */

const row = (data: Record<string, unknown>, extra: Partial<Parameters<typeof submissionEmail>[0]> = {}) => ({
  id: 'sub_test',
  formKey: 'contact',
  data: JSON.stringify(data),
  displayName: 'ישראל ישראלי',
  contact: '050-1234567 · israel@example.com',
  consentMarketing: false,
  ...extra,
});

const options = { siteUrl: 'https://test.example.com', language: 'he-IL', direction: 'rtl' };

describe('the notification e-mail', () => {
  it('names every field as the form does, with its value as a person reads it', () => {
    const { subject, html, text } = submissionEmail(
      row({ name: 'ישראל ישראלי', phone: '050-1234567', topic: 'quote', message: 'שורה אחת\nשורה שתיים' }),
      requireForm('contact'),
      options,
    );
    expect(subject).toBe('פנייה חדשה מהאתר – ישראל ישראלי');
    for (const label of ['שם', 'טלפון', 'הנושא', 'איך נוכל לעזור?']) expect(html).toContain(`>${label}</th>`);
    expect(html).toContain('בקשת הצעת מחיר');
    expect(html).not.toMatch(/>(name|phone|topic|message)<\/th>/);
    expect(html).not.toContain('>quote<');
    expect(html).toContain('שורה אחת<br>שורה שתיים');
    expect(html).toContain('dir="rtl" lang="he"');
    expect(html).toContain('טופס יצירת קשר');
    expect(html).toContain('https://test.example.com/admin/inbox/sub_test');
    expect(text).toContain('הנושא: בקשת הצעת מחיר');
    expect(text).toContain('איך נוכל לעזור?:\n  שורה אחת\n  שורה שתיים');
    expect(text).toContain('פתיחת הפנייה בממשק הניהול: https://test.example.com/admin/inbox/sub_test');
  });

  it('reads every kind of answer, and leaves out only what was not answered', () => {
    const { html, text } = submissionEmail(row({
      fullName: 'דנה', rooms: 3, budget: 12500, startDate: '2026-11-02', visitAt: '2026-11-03T09:05', area: 'center',
      contactTime: 'morning', services: ['design', 'maintenance'], extras: [], existingCustomer: false, termsAccepted: true,
      companySite: 'https://example.co.il', email: '',
    }, { formKey: referenceForm.key }), referenceForm, options);
    expect(text).toContain('מספר חדרים: 3');
    expect(text).toContain('תקציב משוער: 12,500 ₪');
    expect(text).toContain('תאריך התחלה רצוי: 02.11.2026');
    expect(text).toContain('מועד לביקור: 03.11.2026, 09:05');
    expect(text).toContain('אזור: מרכז');
    expect(text).toContain('מתי נוח לחזור אליך: בוקר');
    expect(text).toContain('השירותים שמעניינים אותך:\n  תכנון ועיצוב\n  תחזוקה שוטפת');
    expect(html).toContain('תכנון ועיצוב<br>תחזוקה שוטפת');
    // "No" is an answer; an empty box and an empty group are not.
    expect(text).toContain('אני כבר לקוח/ה: לא');
    expect(text).toContain('קראתי ואני מסכים/ה לתנאי השירות: כן');
    expect(text).not.toContain('תוספות');
    expect(text).not.toMatch(/^מייל:/m);
    // A visitor's address is text, never a link put in front of the owner.
    expect(html).toContain('https://example.co.il');
    expect(html).not.toContain('href="https://example.co.il"');
  });

  it('keeps what an older version of the form asked, under its stored name', () => {
    const { html, text } = submissionEmail(row({ name: 'א', budget_old: 'גבוה', topic: 'retired-topic' }), requireForm('contact'), options);
    expect(html).toContain('budget_old (שדה שהוסר מהטופס)');
    expect(text).toContain('budget_old (שדה שהוסר מהטופס): גבוה');
    expect(text).toContain('הנושא: retired-topic');
  });

  it('still sends the details of a submission whose form is gone, or whose data is damaged', () => {
    const gone = submissionEmail(row({ city: 'חיפה' }, { formKey: 'deleted-form' }), undefined, options);
    expect(gone.text).toContain('city (שדה שהוסר מהטופס): חיפה');
    const broken = submissionEmail(row({}, { data: '{not json' }), requireForm('contact'), options);
    expect(broken.html).toContain('ישראל ישראלי');
  });

  it('puts nothing a visitor typed into the page as markup', () => {
    const payload = '<img src=x onerror=alert(1)><script>alert(2)</script>"\'&';
    const form = { ...requireForm('contact'), label: '<b>טופס</b>' };
    const { subject, html } = submissionEmail(
      row({ name: payload, message: payload, [`<i>${payload}</i>`]: payload }, { displayName: `${payload}\r\nBcc: x@evil.example`, contact: payload }),
      form,
      options,
    );
    expect(html).not.toMatch(/<img|<script|<i>|<b>|onerror=alert\(1\)>/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(2)&lt;/script&gt;&quot;&#39;&amp;');
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('follows the site\'s language and direction', () => {
    const { html } = submissionEmail(row({ name: 'A' }), requireForm('contact'), { ...options, language: 'en-US', direction: 'ltr' });
    expect(html).toContain('dir="ltr" lang="en"');
    expect(html).toContain('<th align="left"');
  });

  it('says when the visitor agreed to marketing', () => {
    const { text } = submissionEmail(row({ name: 'א' }, { consentMarketing: true }), requireForm('contact'), options);
    expect(text).toContain('אישור דיוור: כן');
    expect(submissionEmail(row({ name: 'א' }), requireForm('contact'), options).text).not.toContain('אישור דיוור');
  });
});

describe('the reply address', () => {
  it('is the visitor\'s own e-mail, so the owner can just press Reply', () => {
    expect(replyAddress({ data: JSON.stringify({ name: 'דנה', email: ' dana@example.co.il ' }) }, requireForm('contact'))).toBe('dana@example.co.il');
  });

  it('is never anything that could add a header or a second recipient', () => {
    const form = requireForm('contact');
    for (const email of ['a@b.co\r\nBcc: x@evil.example', 'a@b.co, x@evil.example', '"x" <a@b.co>', 'not-an-address', '', `${'a'.repeat(250)}@b.co`]) {
      expect(replyAddress({ data: JSON.stringify({ email }) }, form), email).toBeUndefined();
    }
    expect(replyAddress({ data: '{not json' }, form)).toBeUndefined();
    expect(replyAddress({ data: JSON.stringify({ email: 'a@b.co' }) }, undefined)).toBeUndefined();
  });

  it('comes only from a field the form declares as e-mail', () => {
    // A free-text field holding an address is not where the visitor asked to be answered.
    expect(replyAddress({ data: JSON.stringify({ message: 'a@b.co' }) }, requireForm('contact'))).toBeUndefined();
  });
});

describe('the outbox, with a mail service that fails once', () => {
  const saved: Record<string, string | undefined> = {};
  const sent: Array<{ to: string[]; subject: string; html: string; text: string; reply_to?: string }> = [];
  let failNext = true;

  beforeAll(async () => {
    for (const name of ['EMAIL_API_URL', 'EMAIL_API_KEY', 'EMAIL_FROM']) saved[name] = process.env[name];
    process.env.EMAIL_API_URL = 'https://mail.example.test/emails';
    process.env.EMAIL_API_KEY = 'test-only-key';
    process.env.EMAIL_FROM = 'site@example.test';
    resetEnvCache();
    await ensureSchemas();
    await saveSettingsGroup('contact', { notificationEmail: 'owner@example.test' }, SYSTEM_ACTOR);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url !== 'https://mail.example.test/emails') throw new Error(`unexpected request to ${url}`);
      if (failNext) {
        failNext = false;
        return new Response('down', { status: 503 });
      }
      sent.push(JSON.parse(String(init.body)));
      return new Response('{"id":"1"}', { status: 200 });
    }));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetEnvCache();
  });

  it('keeps the enquiry, retries on the backoff, and sends the same readable e-mail', async () => {
    expect(env.emailConfigured).toBe(true);
    const submissionId = newId('sub');
    const notificationId = newId('ntf');
    const now = new Date();
    await adminDb().insert(submissions).values({
      id: submissionId, formKey: 'contact', data: JSON.stringify({ name: 'דנה', phone: '050-7654321', email: 'dana@example.co.il', topic: 'service', message: 'בדיקת תור' }),
      status: 'new', displayName: 'דנה', contact: '050-7654321', createdAt: now, updatedAt: now,
    });
    await adminDb().insert(notificationsTable).values({
      id: notificationId, subjectType: 'submission', subjectId: submissionId, channel: 'email', status: 'pending',
      attempts: 0, lastError: '', nextAttemptAt: now, createdAt: now, sentAt: null,
    });
    const notification = async () => (await adminDb().select().from(notificationsTable).where(eq(notificationsTable.id, notificationId)))[0]!;

    expect((await notificationStatus(submissionId))?.status).toBe('pending');

    const first = await drainNotifications(50);
    expect(first.failed).toBe(1);
    // What the inbox shows: waiting for its next retry, with the kind of failure.
    expect(await notificationStatus(submissionId)).toMatchObject({ status: 'pending', attempts: 1, lastError: 'HTTP 503', sentAt: null });
    expect((await notificationStatus(submissionId))?.nextAttemptAt).toBeTruthy();
    const afterFailure = await notification();
    expect(afterFailure.status).toBe('pending');
    expect(afterFailure.attempts).toBe(1);
    expect(afterFailure.lastError).toBe('HTTP 503');
    const wait = afterFailure.nextAttemptAt.getTime() - Date.now();
    expect(wait).toBeGreaterThan(55_000);
    expect(wait).toBeLessThanOrEqual(60_000);

    // Not due yet: a second run sends nothing.
    expect((await drainNotifications(50)).sent).toBe(0);
    expect(sent).toHaveLength(0);

    await adminDb().update(notificationsTable).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(notificationsTable.id, notificationId));
    const second = await drainNotifications(50);
    expect(second.sent).toBe(1);
    const delivered = await notification();
    expect(delivered.status).toBe('sent');
    expect(delivered.attempts).toBe(2);
    expect(delivered.sentAt).toBeTruthy();
    expect(await notificationStatus(submissionId)).toMatchObject({ status: 'sent', attempts: 2, nextAttemptAt: null });
    expect(await notificationStatus(newId('sub'))).toBeNull();

    expect(sent).toHaveLength(1);
    const [mail] = sent;
    expect(mail!.to).toEqual(['owner@example.test']);
    expect(mail!.reply_to).toBe('dana@example.co.il');
    expect(mail!.subject).toBe('פנייה חדשה מהאתר – דנה');
    expect(mail!.html).toContain('>הנושא</th>');
    expect(mail!.html).toContain('שירות ללקוח קיים');
    expect(mail!.text).toContain('איך נוכל לעזור?: בדיקת תור');

    // Sent once: a later run leaves it alone.
    expect((await drainNotifications(50)).sent).toBe(0);
    expect((await adminDb().select().from(submissions).where(eq(submissions.id, submissionId)))[0]?.status).toBe('new');
  });

  /**
   * Every enquiry drains the whole outbox at once, and so does the scheduled
   * job: two enquiries arriving together used to send each other's e-mail
   * twice. Each notification is claimed before it is sent.
   */
  it('sends each e-mail once when several drains run at the same moment', async () => {
    const before = sent.length;
    const now = new Date();
    const ids = [newId('ntf'), newId('ntf'), newId('ntf')];
    for (const id of ids) {
      const submissionId = newId('sub');
      await adminDb().insert(submissions).values({
        id: submissionId, formKey: 'contact', data: JSON.stringify({ name: id, phone: '050-1111111', topic: 'service', message: 'יחד' }),
        status: 'new', displayName: id, contact: '050-1111111', createdAt: now, updatedAt: now,
      });
      await adminDb().insert(notificationsTable).values({
        id, subjectType: 'submission', subjectId: submissionId, channel: 'email', status: 'pending',
        attempts: 0, lastError: '', nextAttemptAt: now, createdAt: now, sentAt: null,
      });
    }
    const results = await Promise.all([drainNotifications(50), drainNotifications(50), drainNotifications(50)]);
    expect(results.reduce((total, result) => total + result.sent, 0)).toBe(3);
    const mails = sent.slice(before).map((mail) => mail.subject);
    expect(mails).toHaveLength(3);
    expect(new Set(mails).size).toBe(3);
  });

  it('starts no attempt after the deadline, and leaves the rest for the next run', async () => {
    const id = newId('ntf');
    const now = new Date(Date.now() - 1000);
    await adminDb().insert(notificationsTable).values({
      id, subjectType: 'submission', subjectId: newId('sub'), channel: 'email', status: 'pending',
      attempts: 0, lastError: '', nextAttemptAt: now, createdAt: now, sentAt: null,
    });
    const result = await drainNotifications(50, { deadline: Date.now() - 1 });
    expect(result.deferred).toBeGreaterThanOrEqual(1);
    expect((await adminDb().select().from(notificationsTable).where(eq(notificationsTable.id, id)))[0]).toMatchObject({ status: 'pending', attempts: 0 });
    await adminDb().delete(notificationsTable).where(eq(notificationsTable.id, id));
  });
});
