import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { notifications as notificationsTable, submissions } from '@core/db/schema/admin';
import { diagnoseEnvironment, env, resetEnvCache } from '@core/env';
import { newId } from '@core/security/crypto';
import { saveSettingsGroup } from '@core/content/settings';
import { SYSTEM_ACTOR } from '@core/content/entries';
import { drainNotifications } from '@core/integrations/notifications';
import { isQuotaError, isThrottledError, notificationRecipient, readMailRefusal } from '@core/integrations/email-recipients';

/**
 * WHO GETS THE E-MAIL, AND WHAT A FULL QUOTA DOES TO IT.
 *
 * Two optional variables: EMAIL_DEFAULT_TO, for a site whose Settings hold no
 * address yet, and EMAIL_OVERRIDE_TO, which sends a test environment's e-mail
 * to a test inbox whatever its content says. Without them nothing changes.
 *
 * A mail service over its rate limit or its sending quota answers 429, often
 * for a quota several sites share. The e-mail waits and is tried again; it is
 * not given up on because of a day the quota ran out.
 *
 * Its own file: it configures a mail service for the whole worker.
 */

describe('the recipient', () => {
  const contact = { notificationEmail: 'notify@example.test', email: 'public@example.test' };

  it('is what Site Settings say, then the default', () => {
    expect(notificationRecipient(contact, {})).toEqual({ to: 'notify@example.test', source: 'notification' });
    expect(notificationRecipient({ notificationEmail: '', email: 'public@example.test' }, { defaultTo: 'admin@example.test' }))
      .toEqual({ to: 'public@example.test', source: 'public' });
    expect(notificationRecipient({ notificationEmail: '', email: '' }, { defaultTo: 'admin@example.test' }))
      .toEqual({ to: 'admin@example.test', source: 'default' });
    expect(notificationRecipient(undefined, { defaultTo: ' admin@example.test ' })).toEqual({ to: 'admin@example.test', source: 'default' });
    expect(notificationRecipient({ notificationEmail: '', email: '' }, {})).toBeNull();
  });

  it('is the override, whatever Site Settings say', () => {
    expect(notificationRecipient(contact, { overrideTo: 'tests@example.test', defaultTo: 'admin@example.test' }))
      .toEqual({ to: 'tests@example.test', source: 'override' });
  });

  it('is never something that could add a header or a second recipient', () => {
    for (const bad of ['a@b.co\r\nBcc: x@evil.example', 'a@b.co, x@evil.example', '"x" <a@b.co>', 'nope']) {
      expect(notificationRecipient({ notificationEmail: bad, email: '' }, { defaultTo: 'admin@example.test' })?.to).toBe('admin@example.test');
      expect(notificationRecipient(contact, { overrideTo: bad })?.source).toBe('notification');
    }
  });
});

describe('a refusal of the mail service', () => {
  it('keeps the status and the error name, never the message', () => {
    expect(readMailRefusal(429, '{"statusCode":429,"name":"daily_quota_exceeded","message":"You have reached your daily email sending quota for x@y"}', null))
      .toEqual({ error: 'HTTP 429 daily_quota_exceeded', throttled: true });
    expect(readMailRefusal(429, '{"name":"rate_limit_exceeded"}', '2')).toEqual({ error: 'HTTP 429 rate_limit_exceeded', throttled: true, retryAfterSeconds: 2 });
    expect(readMailRefusal(403, '{"name":"validation_error","message":"secret@x"}', '5')).toEqual({ error: 'HTTP 403 validation_error', throttled: false });
    expect(readMailRefusal(503, 'down', null)).toEqual({ error: 'HTTP 503', throttled: false });
    expect(readMailRefusal(400, '{"name":"<script>"}', null).error).toBe('HTTP 400');
    expect(readMailRefusal(429, '{"name":"x"}', 'Wed, 21 Oct 2026 07:28:00 GMT')).toEqual({ error: 'HTTP 429 x', throttled: true });
  });

  it('is read back for the inbox', () => {
    expect(isQuotaError('HTTP 429 monthly_quota_exceeded')).toBe(true);
    expect(isQuotaError('HTTP 429 rate_limit_exceeded')).toBe(false);
    expect(isThrottledError('HTTP 429')).toBe(true);
    expect(isThrottledError('HTTP 4290')).toBe(false);
    expect(isThrottledError('HTTP 503')).toBe(false);
  });
});

describe('the environment', () => {
  const names = ['APP_ENV', 'EMAIL_DEFAULT_TO', 'EMAIL_OVERRIDE_TO'];
  const saved: Record<string, string | undefined> = {};
  beforeAll(() => { for (const name of names) saved[name] = process.env[name]; });
  afterAll(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetEnvCache();
  });

  it('takes one address in each, and warns about a redirect left on in production', () => {
    process.env.EMAIL_DEFAULT_TO = 'admin@example.test';
    process.env.EMAIL_OVERRIDE_TO = 'tests@example.test';
    resetEnvCache();
    let diagnosis = diagnoseEnvironment();
    expect(diagnosis.EMAIL_DEFAULT_TO).toBe('admin@example.test');
    expect(diagnosis.problems.map((p) => p.name)).not.toContain('EMAIL_OVERRIDE_TO');

    process.env.APP_ENV = 'production';
    resetEnvCache();
    diagnosis = diagnoseEnvironment();
    expect(diagnosis.problems.some((p) => p.name === 'EMAIL_OVERRIDE_TO' && p.level === 'warning')).toBe(true);
    process.env.APP_ENV = saved.APP_ENV ?? 'development';
    if (saved.APP_ENV === undefined) delete process.env.APP_ENV;

    process.env.EMAIL_DEFAULT_TO = 'a@b.co, x@evil.example';
    resetEnvCache();
    diagnosis = diagnoseEnvironment();
    expect(diagnosis.problems.some((p) => p.name === 'EMAIL_DEFAULT_TO' && p.level === 'error')).toBe(true);
  });
});

describe('the outbox, with a mail service whose quota ran out', () => {
  const saved: Record<string, string | undefined> = {};
  const sent: Array<{ to: string[] }> = [];
  let answer: () => Response = () => new Response('{"id":"1"}', { status: 200 });
  let requests = 0;

  beforeAll(async () => {
    for (const name of ['EMAIL_API_URL', 'EMAIL_API_KEY', 'EMAIL_FROM', 'EMAIL_DEFAULT_TO', 'EMAIL_OVERRIDE_TO']) saved[name] = process.env[name];
    process.env.EMAIL_API_URL = 'https://mail.example.test/emails';
    process.env.EMAIL_API_KEY = 'test-only-key';
    process.env.EMAIL_FROM = 'Site <site@example.test>';
    delete process.env.EMAIL_OVERRIDE_TO;
    process.env.EMAIL_DEFAULT_TO = 'admin@example.test';
    resetEnvCache();
    await ensureSchemas();
    await saveSettingsGroup('contact', { notificationEmail: '', email: '' }, SYSTEM_ACTOR);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url !== 'https://mail.example.test/emails') throw new Error(`unexpected request to ${url}`);
      requests += 1;
      const response = answer();
      if (response.ok) sent.push(JSON.parse(String(init.body)));
      return response;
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

  beforeEach(async () => {
    await adminDb().update(notificationsTable).set({ status: 'sent' });
    sent.length = 0;
    requests = 0;
  });

  async function enquiry(createdAt = new Date()): Promise<string> {
    const submissionId = newId('sub');
    const id = newId('ntf');
    await adminDb().insert(submissions).values({
      id: submissionId, formKey: 'contact', data: JSON.stringify({ name: 'דנה', phone: '050-7654321', topic: 'service', message: 'מכסה' }),
      status: 'new', displayName: 'דנה', contact: '050-7654321', createdAt, updatedAt: createdAt,
    });
    await adminDb().insert(notificationsTable).values({
      id, subjectType: 'submission', subjectId: submissionId, channel: 'email', status: 'pending',
      attempts: 0, lastError: '', nextAttemptAt: new Date(Date.now() - 1000), createdAt, sentAt: null,
    });
    return id;
  }
  const row = async (id: string) => (await adminDb().select().from(notificationsTable).where(eq(notificationsTable.id, id)))[0]!;
  const due = (id: string) => adminDb().update(notificationsTable).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(notificationsTable.id, id));

  it('sends to EMAIL_DEFAULT_TO while Site Settings hold no address, and to the owner once they do', async () => {
    expect(env.EMAIL_DEFAULT_TO).toBe('admin@example.test');
    await enquiry();
    expect((await drainNotifications(50)).sent).toBe(1);
    expect(sent.map((mail) => mail.to)).toEqual([['admin@example.test']]);

    await saveSettingsGroup('contact', { notificationEmail: 'owner@example.test' }, SYSTEM_ACTOR);
    await enquiry();
    expect((await drainNotifications(50)).sent).toBe(1);
    expect(sent.map((mail) => mail.to)).toEqual([['admin@example.test'], ['owner@example.test']]);
    await saveSettingsGroup('contact', { notificationEmail: '' }, SYSTEM_ACTOR);
  });

  it('waits on a full quota without giving up, stops the run there, and sends once the quota is back', async () => {
    answer = () => new Response('{"statusCode":429,"name":"daily_quota_exceeded","message":"quota"}', { status: 429 });
    const ids = [await enquiry(), await enquiry(), await enquiry()];

    // One request: after a 429 the rest of the run waits.
    const first = await drainNotifications(50);
    expect(requests).toBe(1);
    expect(first).toMatchObject({ sent: 0, failed: 1, deferred: 2 });
    const throttled = await row(ids[0]!);
    expect(throttled).toMatchObject({ status: 'pending', attempts: 0, lastError: 'HTTP 429 daily_quota_exceeded' });
    const wait = throttled.nextAttemptAt.getTime() - Date.now();
    expect(wait).toBeGreaterThan(3500_000);
    expect(wait).toBeLessThanOrEqual(3600_000);
    for (const id of ids.slice(1)) expect(await row(id)).toMatchObject({ status: 'pending', attempts: 0, lastError: '' });

    // Many runs over a day with the quota still out: never given up on.
    for (let run = 0; run < 10; run += 1) {
      await due(ids[0]!);
      await drainNotifications(50);
    }
    expect(await row(ids[0]!)).toMatchObject({ status: 'pending', attempts: 0 });

    answer = () => new Response('{"id":"1"}', { status: 200 });
    for (const id of ids) await due(id);
    expect((await drainNotifications(50)).sent).toBe(3);
    for (const id of ids) expect((await row(id)).status).toBe('sent');
  });

  it('follows Retry-After, within limits', async () => {
    answer = () => new Response('{"name":"rate_limit_exceeded"}', { status: 429, headers: { 'retry-after': '1' } });
    const id = await enquiry();
    await drainNotifications(50);
    let wait = (await row(id)).nextAttemptAt.getTime() - Date.now();
    expect(wait).toBeGreaterThan(55_000);
    expect(wait).toBeLessThanOrEqual(60_000);

    answer = () => new Response('{"name":"rate_limit_exceeded"}', { status: 429, headers: { 'retry-after': '999999' } });
    await due(id);
    await drainNotifications(50);
    wait = (await row(id)).nextAttemptAt.getTime() - Date.now();
    expect(wait).toBeGreaterThan(6 * 3600_000 - 5000);
    expect(wait).toBeLessThanOrEqual(6 * 3600_000);
    answer = () => new Response('{"id":"1"}', { status: 200 });
  });

  it('counts a 429 like any failure once the enquiry is three days old', async () => {
    answer = () => new Response('{"name":"monthly_quota_exceeded"}', { status: 429 });
    const id = await enquiry(new Date(Date.now() - 73 * 3600_000));
    await drainNotifications(50);
    expect(await row(id)).toMatchObject({ status: 'pending', attempts: 1, lastError: 'HTTP 429 monthly_quota_exceeded' });
    answer = () => new Response('{"id":"1"}', { status: 200 });
  });

  it('keeps sending to the test inbox alone when EMAIL_OVERRIDE_TO is set', async () => {
    process.env.EMAIL_OVERRIDE_TO = 'tests@example.test';
    resetEnvCache();
    await saveSettingsGroup('contact', { notificationEmail: 'real-business@example.test', email: 'public@example.test' }, SYSTEM_ACTOR);
    await enquiry();
    expect((await drainNotifications(50)).sent).toBe(1);
    expect(sent.map((mail) => mail.to)).toEqual([['tests@example.test']]);
    delete process.env.EMAIL_OVERRIDE_TO;
    resetEnvCache();
  });
});
