import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { notifications, submissions } from '@core/db/schema/admin';
import { resetEnvCache } from '@core/env';
import { newId } from '@core/security/crypto';
import { saveSettingsGroup } from '@core/content/settings';
import { SYSTEM_ACTOR } from '@core/content/entries';
import { drainNotifications, notificationStatus } from '@core/integrations/notifications';

/**
 * The e-mail outbox under a failing or misconfigured mail service.
 * Own file: it configures a mail service for the whole worker.
 */

const saved: Record<string, string | undefined> = {};
const SECRET = 'qa-not-a-real-key-123456'; // secret-scan: allow — fake value for this test

async function queue(): Promise<string> {
  const submissionId = newId('sub');
  const now = new Date();
  await adminDb().insert(submissions).values({
    id: submissionId, formKey: 'contact', data: JSON.stringify({ name: 'דנה', phone: '050-7654321', email: 'dana@example.co.il' }),
    status: 'new', displayName: 'דנה', contact: '050-7654321', createdAt: now, updatedAt: now,
  });
  await adminDb().insert(notifications).values({
    id: newId('ntf'), subjectType: 'submission', subjectId: submissionId, channel: 'email', status: 'pending',
    attempts: 0, lastError: '', nextAttemptAt: new Date(now.getTime() - 1000), createdAt: now, sentAt: null,
  });
  return submissionId;
}

beforeAll(async () => {
  for (const name of ['EMAIL_API_URL', 'EMAIL_API_KEY', 'EMAIL_FROM']) saved[name] = process.env[name];
  process.env.EMAIL_API_KEY = 'test-only-key';
  process.env.EMAIL_FROM = 'site@example.test';
  await ensureSchemas();
  await saveSettingsGroup('contact', { notificationEmail: 'owner@example.test' }, SYSTEM_ACTOR);
});

afterAll(() => {
  vi.unstubAllGlobals();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  resetEnvCache();
});

describe('the outbox with a failing mail service', () => {
  /**
   * The schema accepts an EMAIL_API_URL with user:password (basic-auth
   * relays). Node's fetch refuses such a URL with an error whose message
   * contains the whole URL, and the raw message is stored in
   * `notifications.lastError` and returned by the admin submissions API.
   */
  it('never stores or shows a credential from the mail service address', async () => {
    process.env.EMAIL_API_URL = `https://relay:${SECRET}@mail.example.test/emails`;
    resetEnvCache();
    const id = await queue();
    await drainNotifications(50);
    const status = await notificationStatus(id);
    expect(status?.lastError ?? '').not.toContain(SECRET);
  });

  it('holds: the enquiry stays stored, the API key is never in lastError, and a hung API is cut off', async () => {
    process.env.EMAIL_API_URL = 'https://mail.example.test/emails';
    resetEnvCache();
    const seenSignals: Array<AbortSignal | undefined> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      seenSignals.push(init.signal ?? undefined);
      throw new Error('connect ECONNREFUSED 10.0.0.1:443');
    }));
    const id = await queue();
    const result = await drainNotifications(50);
    expect(result.failed).toBeGreaterThanOrEqual(1);
    const status = await notificationStatus(id);
    expect(status).toMatchObject({ status: 'pending', attempts: 1 });
    expect(status?.lastError).not.toContain('test-only-key');
    expect(seenSignals.every((signal) => signal instanceof AbortSignal)).toBe(true);
    expect((await adminDb().select().from(submissions).where(eq(submissions.id, id)))[0]?.status).toBe('new');
    vi.unstubAllGlobals();
  });
});
