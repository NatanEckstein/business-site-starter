import { beforeAll, describe, expect, it } from 'vitest';
import { callRoute, setRequestContext } from './helpers/route-harness';
import { eq } from 'drizzle-orm';
import { adminDb, ensureSchemas, publicWrite } from '@core/db/client';
import * as pub from '@core/db/schema/public';
import { sessions } from '@core/db/schema/admin';
import { sha256 } from '@core/security/crypto';
import { issueCsrfToken } from '@core/security/csrf';
import { sessionCookieName } from '@core/auth/policy';
import { SYSTEM_ACTOR, createEntry, publishEntry, updateEntry } from '@core/content/entries';
import { getAdminSettings, getSiteSettings, saveSettingsGroup } from '@core/content/settings';
import { evaluateReadiness, launchReadiness, type ReadinessInput } from '@core/content/readiness';
import { listingHasContent, readReferencing, readRelation, readEntry, visibleLinks } from '@core/content/render';
import { requireContentType } from '@core/content/registry';
import { entryJsonLd } from '@core/seo/jsonld';
import { faqItems, testimonialItems } from '@site/content-types/sections';
import sitemap from '../src/app/sitemap';
import robots from '../src/app/robots';
import * as setupRoute from '../src/app/api/admin/v1/setup/route';

/**
 * LAUNCH, AND WHAT SEARCH ENGINES ARE TOLD.
 *
 * A new site starts hidden from search. The owner edits and publishes from the
 * first minute; what waits is the launch, which the server allows only once
 * the readiness list (`@core/content/readiness`) has nothing blocking. After
 * launch the sitemap lists exactly what is published and indexable — and a
 * listing page (`/services`, `/blog`) only once it has something to list.
 *
 * Content types, routes and settings here are the reference site's
 * (vitest.config.ts). That the site's own listing pages answer 404 while
 * empty, as the sitemap and the menus assume, is tests/site-listings.test.ts.
 */

const BASE = 'https://test.example.com';

beforeAll(async () => {
  await ensureSchemas();
});

async function asAdmin() {
  const secret = `launch-session-${Math.random().toString(36).slice(2)}`;
  const id = sha256(secret);
  const now = new Date();
  await adminDb().insert(sessions).values({
    id, adminEmail: 'owner@example.com', authMethod: 'google', createdAt: now, lastSeenAt: now,
    expiresAt: new Date(now.getTime() + 3_600_000), reauthAt: now, ipHash: null, userAgent: 'test', revokedAt: null,
  });
  return { cookies: { [sessionCookieName()]: secret }, headers: { 'x-csrf-token': issueCsrfToken(id) } };
}

const paths = async () => (await sitemap()).map((item) => new URL(item.url).pathname);

// ── The decision ────────────────────────────────────────────────────────────

describe('launch readiness, decided', () => {
  const ready: ReadinessInput = {
    settingsGaps: [], homePublished: true, contactPublished: true, privacyPublished: true, invalidEntries: [],
    formProblems: [], inboxReachable: true, emailConfigured: true, deploymentProblems: [], launched: false,
  };

  it('is ready when nothing is open, and says whether the site is already launched', () => {
    const result = evaluateReadiness(ready);
    expect(result.ready).toBe(true);
    expect(result.launched).toBe(false);
    expect(result.checks.every((check) => check.ok)).toBe(true);
    expect(evaluateReadiness({ ...ready, launched: true }).launched).toBe(true);
  });

  it.each<[string, Partial<ReadinessInput>]>([
    ['settings', { settingsGaps: [{ groupLabel: 'פרטי העסק', label: 'שם העסק', href: '/admin/settings?group=business&field=name' }] }],
    ['home', { homePublished: false }],
    ['content', { invalidEntries: [{ type: 'service', label: 'שירות', title: 'עיצוב' }] }],
    ['form', { formProblems: ['טופס בלי שדות'] }],
    ['form', { inboxReachable: false }],
    ['deployment', { deploymentProblems: ['CRON_SECRET: חסר'] }],
  ])('blocks launch on %s', (key, change) => {
    const result = evaluateReadiness({ ...ready, ...change });
    expect(result.ready).toBe(false);
    const check = result.checks.find((item) => item.key === key)!;
    expect(check.ok).toBe(false);
    expect(check.blocking).toBe(true);
    expect(check.href).toMatch(/^\/admin/);
  });

  it.each<[string, Partial<ReadinessInput>]>([
    ['email', { emailConfigured: false }],
    ['contact', { contactPublished: false }],
    ['privacy', { privacyPublished: false }],
  ])('only recommends %s', (key, change) => {
    const result = evaluateReadiness({ ...ready, ...change });
    expect(result.ready).toBe(true);
    const check = result.checks.find((item) => item.key === key)!;
    expect(check.ok).toBe(false);
    expect(check.blocking).toBe(false);
  });

  it('names what is missing in the owner\'s words, and links to where it is fixed', () => {
    const result = evaluateReadiness({
      ...ready,
      settingsGaps: [{ groupLabel: 'יצירת קשר', label: 'טלפון / מייל', href: '/admin/settings?group=contact&field=phone' }],
      invalidEntries: [{ type: 'service', label: 'שירות', title: 'עיצוב גרפי' }],
    });
    const settings = result.checks.find((item) => item.key === 'settings')!;
    expect(settings.detail).toContain('יצירת קשר – טלפון / מייל');
    expect(settings.href).toBe('/admin/settings?group=contact&field=phone');
    const content = result.checks.find((item) => item.key === 'content')!;
    expect(content.detail).toContain('שירות „עיצוב גרפי”');
    expect(content.href).toBe('/admin/content/service');
    // An inbox the server cannot reach is said plainly, not as a form problem.
    expect(evaluateReadiness({ ...ready, inboxReachable: false }).checks.find((item) => item.key === 'form')!.detail).toContain('מסד הניהול');
  });
});

// ── The gate, on a real database ────────────────────────────────────────────

describe('a new site, from hidden to launched', () => {
  it('starts hidden from search engines', async () => {
    expect((await getSiteSettings()).seo.noindexSite).toBe(true);
    expect(await robots()).toEqual({ rules: [{ userAgent: '*', disallow: '/' }] });
    expect(await sitemap()).toEqual([]);
  });

  it('refuses to launch while something blocking is open, and changes nothing', async () => {
    const readiness = await launchReadiness();
    expect(readiness.ready).toBe(false);
    expect(readiness.launched).toBe(false);
    const open = readiness.checks.filter((check) => check.blocking && !check.ok).map((check) => check.key);
    expect(open).toEqual(expect.arrayContaining(['settings', 'home']));

    await expect(saveSettingsGroup('seo', { noindexSite: false }, SYSTEM_ACTOR))
      .rejects.toMatchObject({ status: 422, code: 'not_ready' });
    expect((await getAdminSettings()).seo.noindexSite).toBe(true);

    const auth = await asAdmin();
    const refused = await callRoute(setupRoute.POST, `${BASE}/api/admin/v1/setup`, {}, { ...auth, method: 'POST', body: { action: 'launch' } });
    expect(refused.status).toBe(422);
    const error = refused.body.error as { code: string; details?: Record<string, string> };
    expect(error.code).toBe('not_ready');
    expect(Object.keys(error.details ?? {})).toEqual(expect.arrayContaining(['settings', 'home']));
    expect((await getSiteSettings()).seo.noindexSite).toBe(true);
  });

  it('lets the owner edit, save and publish before launch', async () => {
    const page = await createEntry('page', { slug: 'about', title: 'אודות', data: { body: 'מי אנחנו' } }, SYSTEM_ACTOR);
    await publishEntry(page.id, SYSTEM_ACTOR);
    expect(await readEntry('page', 'about')).not.toBeNull();
    await saveSettingsGroup('business', { name: 'סטודיו לבדיקה' }, SYSTEM_ACTOR);
    expect((await getSiteSettings()).business.name).toBe('סטודיו לבדיקה');
  });

  it('shows the readiness list to a signed-in admin only', async () => {
    expect((await callRoute(setupRoute.GET, `${BASE}/api/admin/v1/setup`, {})).status).toBe(401);
    const auth = await asAdmin();
    const listed = await callRoute(setupRoute.GET, `${BASE}/api/admin/v1/setup`, {}, auth);
    expect(listed.status).toBe(200);
    expect((listed.body.readiness as { checks: unknown[] }).checks.length).toBeGreaterThan(4);
  });

  it('refuses launch while published content no longer meets its type, and names it', async () => {
    await saveSettingsGroup('contact', { email: 'owner@example.com' }, SYSTEM_ACTOR);
    await saveSettingsGroup('seo', { defaultTitle: 'סטודיו לבדיקה בירושלים', defaultDescription: 'שירות מקצועי באזור ירושלים, עם תשובה ביום העבודה.' }, SYSTEM_ACTOR);
    const home = await createEntry('home', { slug: 'home', title: 'דף הבית', data: { heroTitle: 'עיצוב שעובד בשבילך' } }, SYSTEM_ACTOR);
    await publishEntry(home.id, SYSTEM_ACTOR);

    // A published page whose stored text no longer passes its type — a field
    // made required after it was published, say.
    const service = await createEntry('service', { slug: 'broken', title: 'שירות שבור', data: { summary: 'תקציר' } }, SYSTEM_ACTOR);
    await publishEntry(service.id, SYSTEM_ACTOR);
    await publicWrite().update(pub.entries).set({ data: JSON.stringify({ summary: '' }) }).where(eq(pub.entries.id, service.id));

    const blocked = await launchReadiness();
    expect(blocked.ready).toBe(false);
    const content = blocked.checks.find((check) => check.key === 'content')!;
    expect(content.ok).toBe(false);
    expect(content.detail).toContain('שירות שבור');

    // Saving and publishing it again repairs the public copy.
    await updateEntry(service.id, { slug: 'broken', title: 'שירות שבור', data: { summary: 'תקציר מתוקן' } }, SYSTEM_ACTOR);
    await publishEntry(service.id, SYSTEM_ACTOR);
    expect((await launchReadiness()).checks.find((check) => check.key === 'content')!.ok).toBe(true);
  });

  it('launches once nothing blocking is open, through the same action the dashboard uses', async () => {
    const readiness = await launchReadiness();
    expect(readiness.checks.filter((check) => check.blocking && !check.ok)).toEqual([]);
    expect(readiness.ready).toBe(true);

    const auth = await asAdmin();
    const launched = await callRoute(setupRoute.POST, `${BASE}/api/admin/v1/setup`, {}, { ...auth, method: 'POST', body: { action: 'launch' } });
    expect(launched.status).toBe(200);
    expect((await getSiteSettings()).seo.noindexSite).toBe(false);
    expect((await launchReadiness()).launched).toBe(true);

    const rules = await robots();
    expect(rules.sitemap).toBe(`${BASE}/sitemap.xml`);
    expect(rules.rules).toEqual([{ userAgent: '*', allow: '/', disallow: ['/admin', '/api/'] }]);
  });

  it('hides the site again at once, and launches again without a detour', async () => {
    await saveSettingsGroup('seo', { noindexSite: true }, SYSTEM_ACTOR);
    expect(await sitemap()).toEqual([]);
    await saveSettingsGroup('seo', { noindexSite: false }, SYSTEM_ACTOR);
    expect((await getSiteSettings()).seo.noindexSite).toBe(false);
  });

  it('refuses an unknown setup action', async () => {
    const auth = await asAdmin();
    const result = await callRoute(setupRoute.POST, `${BASE}/api/admin/v1/setup`, {}, { ...auth, method: 'POST', body: { action: 'delete-everything' } });
    expect(result.status).toBe(400);
  });
});

// ── After launch: the sitemap and the listing pages ─────────────────────────

describe('what the sitemap lists after launch', () => {
  it('leaves an empty listing out, and hides menu links to it', async () => {
    setRequestContext();
    // The service published above is the only one; there is no post yet.
    expect(await listingHasContent('/blog')).toBe(false);
    expect(await listingHasContent('/services')).toBe(true);
    expect(await listingHasContent('/contact')).toBe(true);
    const listed = await paths();
    expect(listed).not.toContain('/blog');
    expect(listed).toEqual(expect.arrayContaining(['/', '/services', '/services/broken', '/contact', '/accessibility', '/about']));
    const links = await visibleLinks([{ label: 'שירותים', href: '/services' }, { label: 'בלוג', href: '/blog' }, { label: 'צור קשר', href: '/contact#form' }]);
    expect(links.map((link) => link.href)).toEqual(['/services', '/contact#form']);
  });

  it('adds a published post, its listing and its category, and drops what is marked noindex', async () => {
    const category = await createEntry('category', { slug: 'guides', title: 'מדריכים', data: { description: 'מדריכים קצרים.' } }, SYSTEM_ACTOR);
    await publishEntry(category.id, SYSTEM_ACTOR);
    const post = await createEntry('post', {
      slug: 'first-guide', title: 'מדריך ראשון', data: { excerpt: 'תקציר', body: 'גוף', categories: [category.id] },
    }, SYSTEM_ACTOR);
    await publishEntry(post.id, SYSTEM_ACTOR);
    const hidden = await createEntry('post', {
      slug: 'hidden-guide', title: 'מדריך מוסתר', data: { excerpt: 'תקציר', body: 'גוף' }, seo: { noindex: true },
    }, SYSTEM_ACTOR);
    await publishEntry(hidden.id, SYSTEM_ACTOR);

    const listed = await paths();
    expect(listed).toEqual(expect.arrayContaining(['/blog', '/blog/first-guide', '/blog/category/guides']));
    expect(listed).not.toContain('/blog/hidden-guide');
    expect(await listingHasContent('/blog')).toBe(true);

    const inCategory = await readReferencing('post', 'categories', category.id);
    expect(inCategory.map((entry) => entry.slug)).toEqual(['first-guide']);
  });

  it('leaves out a fixed page whose "hide from search" switch is on', async () => {
    const current = (await getAdminSettings()).staticSeo;
    try {
      await saveSettingsGroup('staticSeo', { ...current, blogNoindex: true, servicesNoindex: false }, SYSTEM_ACTOR);
      const listed = await paths();
      expect(listed).not.toContain('/blog');
      expect(listed).toContain('/services');
      // The posts themselves are still pages Google may index.
      expect(listed).toContain('/blog/first-guide');
    } finally {
      await saveSettingsGroup('staticSeo', current, SYSTEM_ACTOR);
    }
  });

  it('drops the services listing once no service is published', async () => {
    setRequestContext();
    expect(await listingHasContent('/services')).toBe(true);
    await publicWrite().delete(pub.entries).where(eq(pub.entries.type, 'service'));
    expect(await listingHasContent('/services')).toBe(false);
    expect(await paths()).not.toContain('/services');
  });
});

// ── Preview reads drafts through relations too ──────────────────────────────

describe('relations while previewing', () => {
  it('reads a draft\'s categories from the working copy, and only for an admin', async () => {
    const published = await createEntry('category', { slug: 'published-topic', title: 'נושא שפורסם', data: {} }, SYSTEM_ACTOR);
    await publishEntry(published.id, SYSTEM_ACTOR);
    const draftOnly = await createEntry('category', { slug: 'draft-topic', title: 'נושא בטיוטה', data: {} }, SYSTEM_ACTOR);
    const post = await createEntry('post', {
      slug: 'relation-preview', title: 'כתבה', data: { excerpt: 'תקציר', body: 'גוף', categories: [published.id] },
    }, SYSTEM_ACTOR);
    await publishEntry(post.id, SYSTEM_ACTOR);
    // The draft now points at a category that is not published yet.
    await updateEntry(post.id, { slug: 'relation-preview', title: 'כתבה', data: { excerpt: 'תקציר', body: 'גוף', categories: [draftOnly.id, published.id] } }, SYSTEM_ACTOR);

    setRequestContext();
    const live = (await readEntry('post', 'relation-preview'))!;
    expect((await readRelation(live, 'categories')).map((entry) => entry.slug)).toEqual(['published-topic']);

    const auth = await asAdmin();
    setRequestContext({ cookies: auth.cookies, draft: true });
    const draft = (await readEntry('post', 'relation-preview'))!;
    expect((await readRelation(draft, 'categories')).map((entry) => entry.slug)).toEqual(['draft-topic', 'published-topic']);
    expect((await readReferencing('post', 'categories', draftOnly.id)).map((entry) => entry.slug)).toEqual(['relation-preview']);

    // Draft mode without a live admin session is what every visitor sees.
    setRequestContext({ draft: true });
    const visitor = (await readEntry('post', 'relation-preview'))!;
    expect((await readRelation(visitor, 'categories')).map((entry) => entry.slug)).toEqual(['published-topic']);
    expect(await readReferencing('post', 'categories', draftOnly.id)).toEqual([]);
    setRequestContext();
  });
});

// ── Sections and structured data ───────────────────────────────────────────

describe('FAQ and testimonial sections', () => {
  it('shows only complete questions', () => {
    expect(faqItems({ faqs: [
      { question: ' כמה זה עולה? ', answer: 'תלוי בהיקף.' },
      { question: 'בלי תשובה', answer: '' },
      { question: '', answer: 'בלי שאלה' },
      'not an object', null,
    ] })).toEqual([{ question: 'כמה זה עולה?', answer: 'תלוי בהיקף.' }]);
    expect(faqItems(undefined)).toEqual([]);
    expect(faqItems({ faqs: 'not a list' })).toEqual([]);
  });

  it('shows a testimonial only once the customer approved it', () => {
    expect(testimonialItems({ testimonials: [
      { quote: 'הגיעו ביום ראשון.', name: 'דנה', role: 'רמת גן', approved: true },
      { quote: 'עוד לא אושר.', name: 'יוסי', approved: false },
      { quote: 'אושר כטקסט, לא כבוליאני.', name: 'רון', approved: 'true' },
      { quote: '', name: 'ריק', approved: true },
    ] })).toEqual([{ quote: 'הגיעו ביום ראשון.', name: 'דנה', role: 'רמת גן' }]);
  });
});

describe('structured data an editor adds', () => {
  it('may add properties, but never changes what the object is', async () => {
    const service = await createEntry('service', {
      slug: 'jsonld-override', title: 'שירות', data: { summary: 'תקציר' },
      seo: { structuredData: { '@type': 'Person', '@context': 'https://evil.example', areaServed: 'ירושלים' } },
    }, SYSTEM_ACTOR);
    await publishEntry(service.id, SYSTEM_ACTOR);
    setRequestContext();
    const entry = (await readEntry('service', 'jsonld-override'))!;
    const json = (await entryJsonLd(requireContentType('service'), entry, '/services/jsonld-override')) as Record<string, unknown>;
    expect(json['@type']).toBe('Service');
    expect(json['@context']).toBe('https://schema.org');
    expect(json.areaServed).toBe('ירושלים');
  });
});
