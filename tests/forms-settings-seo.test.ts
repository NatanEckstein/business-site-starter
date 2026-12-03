import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ensureSchemas } from '@core/db/client';
import { cleanPagePath, issueFormToken, verifyFormToken, submitForm, listSubmissions, getSubmission, setSubmissionStatus } from '@core/forms/service';
import { CONSENT_ERROR_KEY } from '@core/forms/types';
import { validateForms, requireForm, allForms } from '@core/forms/registry';
import { getAdminSettings, getSiteSettings, saveSettingsGroup, findSettingsGaps } from '@core/content/settings';
import { analyzeSeo, seoScore, searchPreview, SEO_GUIDANCE } from '@core/seo/analysis';
import { SYSTEM_ACTOR } from '@core/content/entries';
// `@site/settings` is the reference site the engine is tested against
// (vitest.config.ts); `../src/site/settings` is the site this repository ships.
import { siteSettingsDefaults } from '@site/settings';
import { settingsGroups as siteSettingsGroups, siteSettingsDefaults as siteDefaults } from '../src/site/settings';
import { organizationJsonLd } from '@core/seo/jsonld';
import { uploadMedia } from '@core/media/service';

beforeAll(async () => {
  await ensureSchemas();
});

/** Forms are where a site earns its keep, so losing one is the worst failure. */
describe('form definitions', () => {
  it('ships valid definitions', () => {
    expect(validateForms()).toEqual([]);
    expect(allForms().length).toBeGreaterThan(0);
    expect(requireForm('contact').fields.length).toBeGreaterThan(2);
  });
});

describe('form tokens', () => {
  it('rejects a submission that arrives impossibly fast', () => {
    const token = issueFormToken('contact');
    expect(verifyFormToken(token, 'contact', 3).ok).toBe(false);
    expect(verifyFormToken(token, 'contact', 0).ok).toBe(true);
  });

  it('rejects a token issued for a different form, or forged', () => {
    const token = issueFormToken('contact');
    expect(verifyFormToken(token, 'other', 0).ok).toBe(false);
    expect(verifyFormToken(`${token}x`, 'contact', 0).ok).toBe(false);
    expect(verifyFormToken(undefined, 'contact', 0).ok).toBe(false);
  });
});

describe('submitting a form', () => {
  const valid = { name: 'ישראל ישראלי', phone: '050-1234567', email: 'israel@example.com', topic: 'quote', message: 'אשמח להצעת מחיר.' };

  /** The contact form declares required consent, so every good submission carries it. */
  const meta = (extra: Record<string, unknown> = {}) => ({
    formToken: issueFormToken('contact'),
    consentRequired: true,
    ...extra,
  });

  it('stores a valid submission and shows it in the inbox', async () => {
    const result = await submitForm('contact', valid, meta(), { ipHash: 'hash1' });
    expect(result.ok).toBe(true);

    const detail = await getSubmission(result.id!);
    expect(detail?.displayName).toBe('ישראל ישראלי');
    expect(detail?.contact).toContain('050-1234567');
    expect(detail?.status).toBe('new');
  });

  it('returns per-field errors instead of silently dropping the enquiry', async () => {
    const result = await submitForm('contact', { name: '', phone: 'לא מספר' }, { consentRequired: true }, { ipHash: 'hash2' });
    expect(result.ok).toBe(false);
    expect(result.errors?.name).toBeTruthy();
    expect(result.errors?.phone).toBeTruthy();
  });

  it('quarantines a honeypot hit rather than answering differently', async () => {
    const result = await submitForm(
      'contact',
      { ...valid, name: 'בוט' },
      meta(),
      { ipHash: 'hash3', honeypotValue: 'http://spam.test' },
    );
    expect(result.ok).toBe(true);
    expect(result.quarantined).toBe(true);

    const { submissions } = await listSubmissions({ status: 'spam' });
    expect(submissions.some((row) => row.displayName === 'בוט')).toBe(true);
  });

  it('treats an immediate repeat as the same enquiry, not two', async () => {
    const payload = { ...valid, name: 'כפילות' };
    const first = await submitForm('contact', payload, meta(), { ipHash: 'h' });
    const second = await submitForm('contact', payload, meta(), { ipHash: 'h' });
    expect(second.id).toBe(first.id);
  });

  it('keeps the page the form was sent from, and how it was sent', async () => {
    const result = await submitForm(
      'contact',
      { ...valid, name: 'מעמוד שירות' },
      meta({ landingPage: '/services/branding?ref=x#form' }),
      { ipHash: 'h2', via: 'form' },
    );
    const detail = await getSubmission(result.id!);
    expect(detail?.landingPage).toBe('/services/branding');
    expect(detail?.submittedVia).toBe('form');
  });

  it('stores only a plain path on this site as the page it came from', () => {
    expect(cleanPagePath('/contact')).toBe('/contact');
    expect(cleanPagePath('/blog/x?utm_source=a#top')).toBe('/blog/x');
    for (const hostile of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)', '/a\nb', `/${'x'.repeat(300)}`, 42, null, undefined, {}]) {
      expect(cleanPagePath(hostile), String(hostile)).toBe('');
    }
  });

  it('refuses a submission that skipped the consent the form requires', async () => {
    // The browser blocks this with a checkbox; posting straight at the endpoint
    // does not go through the browser. A stored lead whose consent record says
    // "yes" because nobody checked is the record that must not exist.
    const result = await submitForm(
      'contact',
      { ...valid, name: 'ללא הסכמה' },
      { formToken: issueFormToken('contact') },
      { ipHash: 'no-consent' },
    );
    expect(result.ok).toBe(false);
    expect(result.errors?.[CONSENT_ERROR_KEY]).toBeTruthy();

    const { submissions } = await listSubmissions({ limit: 200 });
    expect(submissions.some((row) => row.displayName === 'ללא הסכמה')).toBe(false);
  });

  it('moves through statuses', async () => {
    const result = await submitForm('contact', { ...valid, name: 'סטטוס' }, meta(), { ipHash: 'h3' });
    await setSubmissionStatus(result.id!, 'done', SYSTEM_ACTOR);
    expect((await getSubmission(result.id!))?.status).toBe('done');
    await expect(setSubmissionStatus(result.id!, 'invented', SYSTEM_ACTOR)).rejects.toThrow();
  });
});

describe('site settings', () => {
  it('falls back to code defaults before anything is saved', async () => {
    const settings = await getSiteSettings();
    expect(settings.locale.direction).toBe('rtl');
    expect(settings.privacy.submissionRetentionDays).toBe(siteSettingsDefaults.privacy.submissionRetentionDays);
  });

  it('saves a group and applies it to the live site at once', async () => {
    await saveSettingsGroup('business', { name: 'עסק לדוגמה', tagline: 'משפט מגדיר' }, SYSTEM_ACTOR);
    expect((await getSiteSettings()).business.name).toBe('עסק לדוגמה');
    expect((await getAdminSettings()).business.name).toBe('עסק לדוגמה');
  });

  it('rejects an invalid value with a field-level message', async () => {
    await expect(saveSettingsGroup('contact', { email: 'not-an-email' }, SYSTEM_ACTOR)).rejects.toMatchObject({
      code: 'validation_failed',
    });
  });

  it('refuses an unknown group', async () => {
    await expect(saveSettingsGroup('nope', {}, SYSTEM_ACTOR)).rejects.toThrow();
  });

  it('reports required fields that are still empty', async () => {
    const gaps = await findSettingsGaps();
    expect(Array.isArray(gaps)).toBe(true);
  });

  it('has a default for every declared field', () => {
    const defaults = siteDefaults as unknown as Record<string, Record<string, unknown>>;
    for (const group of siteSettingsGroups) {
      for (const field of group.fields) {
        expect(defaults[group.key], `missing group ${group.key}`).toBeDefined();
        expect(field.name in defaults[group.key]!, `${group.key}.${field.name}`).toBe(true);
      }
    }
  });
});

/**
 * The SEO coach is a product feature, not a lint rule: its job is to tell a
 * non-technical owner what is wrong and what to do about it.
 */
describe('SEO analysis', () => {
  it('flags a missing title and description with an action', () => {
    const findings = analyzeSeo({ title: '', description: '' });
    const title = findings.find((finding) => finding.field === 'title');
    expect(title?.level).not.toBe('ok');
    expect(title?.action).toBeTruthy();
  });

  it('flags a title that is too long and one that is too short', () => {
    expect(analyzeSeo({ title: 'קצר' }).some((f) => f.field === 'title' && f.level === 'warning')).toBe(true);
    expect(analyzeSeo({ title: 'א'.repeat(90) }).some((f) => f.field === 'title' && f.level === 'warning')).toBe(true);
  });

  it('accepts a well-formed pair', () => {
    const findings = analyzeSeo({
      title: 'עיצוב גינות בירושלים · שם העסק',
      description: 'מתכננים ומבצעים גינות פרטיות בירושלים והסביבה, משלב הרעיון ועד מערכת ההשקיה. מגיעים לסיור ומכינים הצעה מסודרת.',
      imageId: 'med_1',
      slug: 'garden-design',
    });
    expect(findings.filter((f) => f.level === 'error' || f.level === 'warning')).toHaveLength(0);
    expect(seoScore(findings)).toBeGreaterThanOrEqual(95);
  });

  it('treats a duplicate title as an error', () => {
    const findings = analyzeSeo({ title: 'אותה כותרת בדיוק לשני דפים שונים', otherTitles: ['אותה כותרת בדיוק לשני דפים שונים'] });
    expect(findings.some((finding) => finding.level === 'error')).toBe(true);
  });

  it('warns when the page is hidden from search', () => {
    expect(analyzeSeo({ noindex: true }).some((f) => f.field === 'general')).toBe(true);
  });

  it('flags an unhelpful slug and thin content', () => {
    expect(analyzeSeo({ slug: 'item-abc12345' }).some((f) => f.field === 'slug')).toBe(true);
    expect(analyzeSeo({ bodyText: 'שתי מילים' }).some((f) => f.field === 'content')).toBe(true);
  });

  it('previews the result exactly as Google truncates it', () => {
    const preview = searchPreview({ title: 'א'.repeat(100), description: 'ב'.repeat(300), url: '/x' });
    expect(preview.title.length).toBeLessThanOrEqual(SEO_GUIDANCE.title.max);
    expect(preview.description.length).toBeLessThanOrEqual(SEO_GUIDANCE.description.max);
  });
});

/**
 * `sitemap.ts` and `robots.ts` are route handlers, and Next prerenders a route
 * handler at build time unless it says otherwise. That is exactly wrong here:
 * the platform's promise is that publishing takes effect immediately, and a
 * sitemap baked into the build lists only the pages that existed on deploy day
 * while the Settings switch that hides the site from Google never reaches
 * robots.txt at all. Both have to be generated per request.
 */
describe('sitemap and robots stay live', () => {
  for (const route of ['src/app/sitemap.ts', 'src/app/robots.ts']) {
    it(`${route} is generated per request, not at build time`, () => {
      const source = readFileSync(route, 'utf8');
      expect(source).toMatch(/export const dynamic = 'force-dynamic'/);
      expect(source).toMatch(/export const revalidate = 0/);
    });
  }

  it('reads the visibility switch from settings on every call', () => {
    const robots = readFileSync('src/app/robots.ts', 'utf8');
    expect(robots).toContain('await getSiteSettings()');
    expect(robots).toContain('settings.seo?.noindexSite');

    const sitemap = readFileSync('src/app/sitemap.ts', 'utf8');
    expect(sitemap).toContain('await allPublishedRoutes()');
  });
});

describe('organisation structured data', () => {
  const PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001' +
    '0d0a2db40000000049454e44ae426082',
    'hex',
  );

  it('turns the logo media id into the file address, and drops an id that resolves to nothing', async () => {
    const upload = await uploadMedia({ buffer: PNG, originalName: 'logo.png', declaredMime: 'image/png', alt: 'לוגו' }, SYSTEM_ACTOR);
    expect(upload.ok).toBe(true);
    if (!upload.ok) return;
    const business = (await getAdminSettings()).business;
    try {
      await saveSettingsGroup('business', { ...business, name: 'עסק', logoUrl: upload.item.id }, SYSTEM_ACTOR);
      const withLogo = (await organizationJsonLd()) as { logo?: string };
      expect(withLogo.logo).toMatch(/^https:\/\/test\.example\.com\//);
      expect(withLogo.logo).not.toContain(upload.item.id);
      expect(withLogo.logo).toContain(upload.item.url);

      await saveSettingsGroup('business', { ...business, name: 'עסק', logoUrl: 'med_00000000000000000000000000000000' }, SYSTEM_ACTOR);
      const dangling = (await organizationJsonLd()) as { logo?: string };
      expect(dangling.logo).toBeUndefined();
    } finally {
      await saveSettingsGroup('business', business, SYSTEM_ACTOR);
    }
  });
});
