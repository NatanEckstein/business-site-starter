import { beforeAll, describe, expect, it } from 'vitest';
import { deleteMedia, getMedia, getPublicMedia, listMedia, mediaUsage, updateMedia, uploadMedia } from '@core/media/service';
import { altFields, altTextError, missingAltText } from '@core/media/alt';
import { renderToStaticMarkup } from 'react-dom/server';
import { SiteImage } from '@site/components/SiteImage';
import { storageMode, storageLabel } from '@core/media/storage';
import { createEntry, publishEntry, SYSTEM_ACTOR } from '@core/content/entries';
import { submitForm, issueFormToken, listSubmissions, getSubmission } from '@core/forms/service';
import { eq as eqOp } from 'drizzle-orm';
import { adminDb, ensureSchemas } from '@core/db/client';
import { notifications as notificationsTable } from '@core/db/schema/admin';
import { drainNotifications, notificationBacklog, notificationStatus } from '@core/integrations/notifications';
import { env } from '@core/env';

beforeAll(async () => {
  await ensureSchemas();
});

/** A 1×1 PNG, built by hand so the test owns its bytes. */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001' +
  '0d0a2db40000000049454e44ae426082',
  'hex',
);

describe('media', () => {
  it('stores an upload, mirrors it to the content database and keeps alt text', async () => {
    const result = await uploadMedia(
      { buffer: PNG, originalName: 'תמונה של גינה.png', declaredMime: 'image/png', alt: 'גינה אחרי שיפוץ' },
      SYSTEM_ACTOR,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.item.alt).toBe('גינה אחרי שיפוץ');
    expect(result.item.width).toBe(1);
    // The stored key never reflects the original Hebrew filename.
    expect(result.item.url).not.toContain('גינה');

    const publicRow = (await getPublicMedia([result.item.id])).get(result.item.id);
    expect(publicRow?.alt).toBe('גינה אחרי שיפוץ');
  });

  it('rejects a file whose bytes are not an allowed image', async () => {
    const result = await uploadMedia(
      { buffer: Buffer.from('<?php echo 1; ?>'), originalName: 'evil.png', declaredMime: 'image/png' },
      SYSTEM_ACTOR,
    );
    expect(result.ok).toBe(false);
  });

  it('propagates an alt-text correction to the live site without republishing', async () => {
    const upload = await uploadMedia({ buffer: PNG, originalName: 'a.png', declaredMime: 'image/png', alt: 'ישן' }, SYSTEM_ACTOR);
    if (!upload.ok) throw new Error('upload failed');

    await updateMedia(upload.item.id, { alt: 'חדש ומדויק' }, SYSTEM_ACTOR);
    expect((await getPublicMedia([upload.item.id])).get(upload.item.id)?.alt).toBe('חדש ומדויק');
  });

  it('reports where an image is used before it is deleted', async () => {
    const upload = await uploadMedia({ buffer: PNG, originalName: 'used.png', declaredMime: 'image/png', alt: 'בשימוש' }, SYSTEM_ACTOR);
    if (!upload.ok) throw new Error('upload failed');

    const entry = await createEntry(
      'post',
      { slug: 'uses-image', title: 'משתמש בתמונה', data: { excerpt: 'x', body: 'y', cover: upload.item.id } },
      SYSTEM_ACTOR,
    );
    await publishEntry(entry.id, SYSTEM_ACTOR);

    const usage = await mediaUsage(upload.item.id);
    expect(usage.some((row) => row.id === entry.id)).toBe(true);
  });

  it('removes a deleted file from both databases', async () => {
    const upload = await uploadMedia({ buffer: PNG, originalName: 'gone.png', declaredMime: 'image/png', alt: 'למחיקה' }, SYSTEM_ACTOR);
    if (!upload.ok) throw new Error('upload failed');

    expect(await deleteMedia(upload.item.id, SYSTEM_ACTOR)).toBe(true);
    expect(await getMedia(upload.item.id)).toBeNull();
    expect((await getPublicMedia([upload.item.id])).size).toBe(0);
  });

  it('lists and searches the library', async () => {
    const { items, total } = await listMedia({ limit: 100 });
    expect(total).toBeGreaterThan(0);
    expect(items.length).toBeGreaterThan(0);
  });

  it('falls back to local storage outside production', () => {
    expect(storageMode()).toBe('local');
    expect(storageLabel()).toContain('מקומי');
  });
});

/**
 * An image is meaningful (it has a description) or decorative (its alt text is
 * empty on purpose). Empty alt text alone cannot tell the two apart, so the
 * owner's choice is recorded: a decorative image is never reported as missing
 * its description, and never keeps a description that would be read out.
 */
describe('alt text: meaningful or decorative', () => {
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

  it('asks a meaningful image for a description, and nothing of a decorative one', () => {
    expect(altTextError('meaningful', '')).toMatch(/נדרש תיאור חלופי/);
    expect(altTextError('meaningful', '   ')).toMatch(/נדרש תיאור חלופי/);
    expect(altTextError('meaningful', 'מטבח אחרי שיפוץ')).toBe('');
    expect(altTextError('decorative', '')).toBe('');
  });

  it('reports a missing description only for an image that is not decorative', () => {
    expect(missingAltText({ mimeType: 'image/png', alt: '', decorative: false })).toBe(true);
    expect(missingAltText({ mimeType: 'image/png', alt: ' ', decorative: false })).toBe(true);
    expect(missingAltText({ mimeType: 'image/png', alt: '', decorative: true })).toBe(false);
    expect(missingAltText({ mimeType: 'image/png', alt: 'גינה', decorative: false })).toBe(false);
    expect(missingAltText({ mimeType: 'application/pdf', alt: '', decorative: false })).toBe(false);
  });

  it('stores a decorative image with empty alt text, here and on the live site', async () => {
    const upload = await uploadMedia(
      { buffer: PNG, originalName: 'pattern.png', declaredMime: 'image/png', alt: 'נשאר מהטופס', decorative: true },
      SYSTEM_ACTOR,
    );
    if (!upload.ok) throw new Error('upload failed');
    expect(upload.item).toMatchObject({ alt: '', decorative: true });
    expect(missingAltText(upload.item)).toBe(false);
    expect((await getPublicMedia([upload.item.id])).get(upload.item.id)?.alt).toBe('');
  });

  it('leaves out decorative images, and documents, when listing what still needs a description', async () => {
    const missing = await uploadMedia({ buffer: PNG, originalName: 'undescribed.png', declaredMime: 'image/png' }, SYSTEM_ACTOR);
    const decorative = await uploadMedia({ buffer: PNG, originalName: 'ornament.png', declaredMime: 'image/png', decorative: true }, SYSTEM_ACTOR);
    const described = await uploadMedia({ buffer: PNG, originalName: 'described.png', declaredMime: 'image/png', alt: 'חזית החנות' }, SYSTEM_ACTOR);
    const document = await uploadMedia({ buffer: PDF, originalName: 'price-list.pdf', declaredMime: 'application/pdf' }, SYSTEM_ACTOR);
    if (!missing.ok || !decorative.ok || !described.ok || !document.ok) throw new Error('upload failed');

    const ids = new Set((await listMedia({ missingAlt: true, limit: 200 })).items.map((item) => item.id));
    expect(ids.has(missing.item.id)).toBe(true);
    expect(ids.has(decorative.item.id)).toBe(false);
    expect(ids.has(described.item.id)).toBe(false);
    expect(ids.has(document.item.id)).toBe(false);
  });

  it('switches an image between decorative and meaningful, on the live site too', async () => {
    const upload = await uploadMedia({ buffer: PNG, originalName: 'team.png', declaredMime: 'image/png', alt: 'דנה בסדנה' }, SYSTEM_ACTOR);
    if (!upload.ok) throw new Error('upload failed');
    const live = async () => (await getPublicMedia([upload.item.id])).get(upload.item.id)?.alt;

    // Decorative drops the description, so nothing is read out for it.
    expect(await updateMedia(upload.item.id, { decorative: true }, SYSTEM_ACTOR)).toMatchObject({ alt: '', decorative: true });
    expect(await live()).toBe('');
    // A description sent with "decorative" is not kept either.
    expect(await updateMedia(upload.item.id, { alt: 'לא יישמר' }, SYSTEM_ACTOR)).toMatchObject({ alt: '', decorative: true });

    const back = await updateMedia(upload.item.id, { decorative: false, alt: 'דנה מלמדת בסדנה' }, SYSTEM_ACTOR);
    expect(back).toMatchObject({ alt: 'דנה מלמדת בסדנה', decorative: false });
    expect(await live()).toBe('דנה מלמדת בסדנה');

    // Back to meaningful with no description: that is a gap again, and is reported.
    const undescribed = await updateMedia(upload.item.id, { decorative: true }, SYSTEM_ACTOR)
      .then(() => updateMedia(upload.item.id, { decorative: false }, SYSTEM_ACTOR));
    expect(undescribed && missingAltText(undescribed)).toBe(true);
  });

  it('lets a place that is decoration by design hide a description the image has elsewhere', async () => {
    const described = await uploadMedia({ buffer: PNG, originalName: 'kitchen.png', declaredMime: 'image/png', alt: 'מטבח אחרי שיפוץ' }, SYSTEM_ACTOR);
    const ornament = await uploadMedia({ buffer: PNG, originalName: 'wave.png', declaredMime: 'image/png', decorative: true }, SYSTEM_ACTOR);
    if (!described.ok || !ornament.ok) throw new Error('upload failed');
    const render = async (props: Parameters<typeof SiteImage>[0]) => renderToStaticMarkup((await SiteImage(props))!);

    // On its own page the image says what it shows; beside its title in a list it is skipped.
    expect(await render({ mediaId: described.item.id })).toContain('alt="מטבח אחרי שיפוץ"');
    const inList = await render({ mediaId: described.item.id, decorative: true });
    expect(inList).toContain('alt=""');
    expect(inList).not.toContain('מטבח');
    // The owner's "decorative" holds wherever the place does not decide.
    expect(await render({ mediaId: ornament.item.id })).toContain('alt=""');
  });

  it('never marks a document decorative', async () => {
    expect(altFields('application/pdf', 'decorative', 'מחירון')).toEqual({ alt: 'מחירון', decorative: false });
    const upload = await uploadMedia({ buffer: PDF, originalName: 'terms.pdf', declaredMime: 'application/pdf', decorative: true }, SYSTEM_ACTOR);
    if (!upload.ok) throw new Error(upload.error);
    expect(upload.item.decorative).toBe(false);
  });
});

/**
 * Running without a mail service is a documented, supported deployment: the
 * enquiry is stored and shows up in the inbox, and only the e-mail is skipped.
 * If the outbox treated that as a delivery failure, every enquiry on such a
 * site would burn six retries and then park as "failed", putting a permanent
 * red count on the System screen for a site that is working exactly as
 * configured — and burying real failures among the noise. The System screen
 * already says, once, that e-mail is not set up.
 */
describe('notification outbox without a mail service', () => {
  it('skips rather than fails, and does not queue a retry', async () => {
    await ensureSchemas();
    expect(env.emailConfigured).toBe(false);

    const id = `ntf-skip-${Date.now()}`;
    const now = new Date();
    await adminDb().insert(notificationsTable).values({
      id,
      subjectType: 'submission',
      subjectId: 'sub_does_not_matter',
      channel: 'email',
      status: 'pending',
      attempts: 0,
      lastError: '',
      nextAttemptAt: now,
      createdAt: now,
      sentAt: null,
    });

    const before = await notificationBacklog();
    const result = await drainNotifications(50);
    expect(result.skipped).toBeGreaterThan(0);

    const [row] = await adminDb().select().from(notificationsTable)
      .where(eqOp(notificationsTable.id, id)).limit(1);
    expect(row?.status).toBe('skipped');
    // Never retried: a missing mail service does not appear by waiting.
    expect(row?.attempts).toBe(0);

    // And it stays out of the backlog the System screen warns about.
    const after = await notificationBacklog();
    expect(after.failed).toBe(before.failed);
    expect(after.pending).toBeLessThanOrEqual(before.pending);
  });
});

/**
 * The promise the inbox makes: an enquiry is kept whatever happens to the
 * e-mail about it. Here there is no mail service at all — a supported setup.
 */
describe('an enquiry without a mail service', () => {
  it('is in the inbox, and its e-mail is marked as not configured rather than failed', async () => {
    expect(env.emailConfigured).toBe(false);
    const result = await submitForm(
      'contact',
      { name: 'פונה בלי מייל', phone: '050-1234567', topic: 'quote', message: 'שלום' },
      { formToken: issueFormToken('contact'), consentRequired: true },
      { ipHash: 'no-mail', via: 'script' },
    );
    expect(result.ok).toBe(true);
    expect(result.quarantined).toBeFalsy();
    const { submissions } = await listSubmissions({ search: 'פונה בלי מייל' });
    expect(submissions.map((row) => row.id)).toContain(result.id);
    expect((await getSubmission(result.id!))?.status).toBe('new');

    await drainNotifications(50);
    expect((await notificationStatus(result.id!))?.status).toBe('skipped');
  });
});
