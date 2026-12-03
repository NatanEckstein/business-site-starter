import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import axe from 'axe-core';
import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ensureSchemas } from '@core/db/client';
import { resetEnvCache } from '@core/env';
import { createEntry, publishEntry, SYSTEM_ACTOR } from '@core/content/entries';
import { allContentTypes } from '@core/content/registry';
import { entrySchema } from '@core/content/schema';
import { imageDimensions, sniffMime } from '@core/media/upload-guard';
// `@site/content-types` is the reference site the engine is tested against
// (vitest.config.ts); `../src/site/content-types` is the site this repository ships.
import { contentTypes } from '@site/content-types';
import { contentTypes as siteContentTypes } from '../src/site/content-types';
import { accessibilityChecks, type AccessibilityChecks } from '@site/accessibility-checks';
import { GET as inventory } from '../src/app/qa/inventory/route';
import {
  chooseSamples, matchTemplate, normalisePath, NOT_FOUND_TEMPLATE, pageFeatures, pageTemplates, samplesOf, type Candidate,
} from './e2e/helpers/discovery';
import { criteriaOf, exceptionsFor } from './e2e/helpers/axe';
import { FIXTURE_SLUGS, fixtureEntry, fixtureTypes, placeholderPng } from '../scripts/qa/content-fixtures';
import { accessibilityChecksProblems } from '../scripts/qa/accessibility-checks';

/**
 * The machinery behind the browser accessibility suite: how it finds pages,
 * how it picks the few that speak for the rest, what content it tests them
 * with, and what the site may tell it. The browser suite cannot check these —
 * if discovery misses a template, the browser suite passes by not looking.
 */

const SITE_PAGES = (dir = path.join(process.cwd(), 'src/app/(site)')): string[] => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? SITE_PAGES(full) : name === 'page.tsx' ? [full] : [];
});

/**
 * The reference site's page files (the template's example `src/app/(site)`),
 * as empty files in a directory of their own: how files are named as routes
 * is checked on pages that do not change when the site does.
 */
const REFERENCE_PAGES = (): string => {
  const root = mkdtempSync(path.join(tmpdir(), 'reference-pages-'));
  for (const file of [
    'layout.tsx', 'page.tsx', '[slug]/page.tsx', 'accessibility/page.tsx', 'contact/page.tsx', 'services/page.tsx',
    'services/[slug]/page.tsx', 'blog/page.tsx', 'blog/[slug]/page.tsx', 'blog/category/page.tsx', 'blog/category/[slug]/page.tsx',
  ]) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), '');
  }
  return root;
};

describe('templates come from the page files', () => {
  it('finds every page file of the site, and nothing else', () => {
    const templates = pageTemplates();
    expect(templates.map((template) => template.file).sort()).toEqual(SITE_PAGES().map((file) => path.relative(process.cwd(), file).split(path.sep).join('/')).sort());
    const reference = pageTemplates(REFERENCE_PAGES());
    expect(reference.map((template) => template.pattern)).toEqual(expect.arrayContaining(['/', '/[slug]', '/blog/[slug]', '/contact', '/accessibility']));
    expect(reference.find((template) => template.pattern === '/blog/[slug]')?.dynamic).toBe(true);
    expect(reference.find((template) => template.pattern === '/contact')?.dynamic).toBe(false);
  });

  it('names admin screens the same way, route groups left out of the address', () => {
    const patterns = pageTemplates('src/app/admin', '/admin').map((template) => template.pattern);
    expect(patterns).toEqual(expect.arrayContaining(['/admin', '/admin/login', '/admin/content/[type]', '/admin/content/[type]/new', '/admin/content/[type]/[id]']));
    expect(patterns.some((pattern) => pattern.includes('(panel)'))).toBe(false);
  });

  it('gives every routable content type a template, so its pages are found', () => {
    const patterns = pageTemplates().map((template) => template.pattern);
    for (const definition of siteContentTypes) {
      if (definition.route) expect(matchTemplate(definition.route.pattern.replace('[slug]', 'example'), pageTemplates()), definition.name).not.toBeNull();
    }
    expect(patterns).not.toContain(NOT_FOUND_TEMPLATE.pattern);
  });
});

describe('an address is matched the way Next.js matches it', () => {
  const templates = [
    { pattern: '/' }, { pattern: '/[slug]' }, { pattern: '/accessibility' }, { pattern: '/blog' },
    { pattern: '/blog/[slug]' }, { pattern: '/blog/category' }, { pattern: '/blog/category/[slug]' },
    { pattern: '/docs/[...path]' }, { pattern: '/shop/[[...filters]]' },
  ];
  const match = (pathname: string) => matchTemplate(pathname, templates)?.pattern ?? null;

  it('prefers a fixed segment to a dynamic one, and a dynamic one to a catch-all', () => {
    expect(match('/')).toBe('/');
    expect(match('/accessibility')).toBe('/accessibility');
    expect(match('/about')).toBe('/[slug]');
    expect(match('/blog/category')).toBe('/blog/category');
    expect(match('/blog/category/guides')).toBe('/blog/category/[slug]');
    expect(match('/blog/first-post')).toBe('/blog/[slug]');
    expect(match('/docs/a/b/c')).toBe('/docs/[...path]');
    expect(match('/shop')).toBe('/shop/[[...filters]]');
    expect(match('/shop/red/large')).toBe('/shop/[[...filters]]');
    expect(match('/a/b/c')).toBeNull();
  });

  it('keeps only the site\'s own pages from the links it reads', () => {
    const origin = 'http://127.0.0.1:3000';
    expect(normalisePath('/blog/first-post/?page=2#top', origin)).toBe('/blog/first-post');
    expect(normalisePath('http://127.0.0.1:3000/contact', origin)).toBe('/contact');
    expect(normalisePath('https://example.com/contact', origin)).toBeNull();
    expect(normalisePath('mailto:a@example.com', origin)).toBeNull();
    expect(normalisePath('tel:+972500000000', origin)).toBeNull();
    expect(normalisePath('#main', origin)).toBeNull();
    expect(normalisePath('/admin/login', origin)).toBeNull();
    expect(normalisePath('/api/health', origin)).toBeNull();
    expect(normalisePath('/sitemap.xml', origin)).toBeNull();
    expect(normalisePath('/og?path=%2F', origin)).toBeNull();
  });
});

describe('a few pages speak for the rest', () => {
  it('reads the kinds of content in <main> only', () => {
    const { features, textLength } = pageFeatures(`<header><nav><a href="/">x</a></nav></header>
      <main><h1>כותרת</h1><table><tr><th>א</th></tr></table><img alt="" src="a.png"><img alt="תמונה" src="b.png">
      <p>Hello עולם supercalifragilisticexpialidociousandthensome</p><input type="email"><div role="tablist"></div></main>`);
    expect([...features]).toEqual(expect.arrayContaining(['h1', 'table', 'th', 'img (decorative)', 'img (described)', 'Latin text', 'a very long word', 'input[type=email]', 'role=tablist']));
    expect(features.has('nav')).toBe(false);
    expect(textLength).toBeGreaterThan(10);
  });

  const candidate = (path: string, features: string[], textLength = 100): Candidate => ({ path, features: new Set(features), textLength });

  it('chooses the richest, the sparsest, then whatever adds a kind not yet seen', () => {
    const samples = chooseSamples([
      candidate('/blog/a', ['h1', 'p']),
      candidate('/blog/b', ['h1', 'p', 'h2', 'img (described)', 'ul'], 900),
      candidate('/blog/c', ['h1', 'p'], 20),
      candidate('/blog/d', ['h1', 'p', 'table']),
      candidate('/blog/e', ['h1', 'p', 'h2']),
    ], 3);
    expect(samples.map((sample) => sample.path)).toEqual(['/blog/b', '/blog/c', '/blog/d']);
    expect(samples[2]!.reason).toContain('table');
  });

  it('never scans more than asked, and never invents a page', () => {
    const many = Array.from({ length: 50 }, (_, i) => candidate(`/blog/${i}`, ['h1', 'p'], i));
    expect(chooseSamples(many, 3)).toHaveLength(3);
    expect(chooseSamples([candidate('/only', ['h1'])], 3).map((sample) => sample.path)).toEqual(['/only']);
    expect(chooseSamples([], 3)).toEqual([]);
  });

  it('lists every sample once, with the extra addresses after them', () => {
    const list = samplesOf({
      baseURL: '', generatedAt: '', fullScan: false, sources: {}, broken: [], inventory: null,
      templates: [{ pattern: '/blog/[slug]', file: '', dynamic: true, status: 'sampled', found: 9, samples: [{ path: '/blog/a', reason: 'r' }] }],
      extra: [{ path: '/thank-you', reason: 'no link' }],
    });
    expect(list.map((item) => `${item.template} ${item.path}`)).toEqual(['/blog/[slug] /blog/a', 'extraPaths /thank-you']);
  });
});

describe('what the site tells the checks', () => {
  const context = {
    templates: [...pageTemplates().map((template) => template.pattern), NOT_FOUND_TEMPLATE.pattern],
    rules: axe.getRules().map((rule) => rule.ruleId),
    today: '2026-11-18',
  };
  const config = (patch: Partial<AccessibilityChecks>): AccessibilityChecks => ({ ...accessibilityChecks, ...patch });
  const exception = { rule: 'color-contrast', paths: ['/blog/[slug]'], reason: 'טקסט מעל תמונת שער; תיקון בעיצוב הבא', reviewBy: '2027-01-31' };

  it('ships a configuration that passes its own check', () => {
    expect(accessibilityChecksProblems(accessibilityChecks, { ...context, today: new Date().toISOString().slice(0, 10) })).toEqual([]);
  });

  it('accepts a reasoned exception with a near review date', () => {
    expect(accessibilityChecksProblems(config({ exceptions: [exception] }), context)).toEqual([]);
  });

  it('refuses an exception without a reason, past its date, too far ahead, or for a rule axe lacks', () => {
    const problems = (patch: object) => accessibilityChecksProblems(config({ exceptions: [{ ...exception, ...patch }] }), context).join('\n');
    expect(problems({ reason: '' })).toMatch(/חסרה סיבה/);
    expect(problems({ reviewBy: '2026-11-01' })).toMatch(/עבר/);
    expect(problems({ reviewBy: '2028-06-01' })).toMatch(/לשנה לכל היותר/);
    expect(problems({ reviewBy: 'soon' })).toMatch(/YYYY-MM-DD/);
    expect(problems({ rule: 'not-a-rule' })).toMatch(/אינו מכיר/);
  });

  it('refuses a skipped template that does not exist and an extra address that is not one', () => {
    const problems = accessibilityChecksProblems(config({
      skipTemplates: [{ pattern: '/portfolio/[slug]', reason: 'עמודי תיק עבודות שעוד לא נבנו' }],
      extraPaths: [{ path: 'thank-you', reason: 'עמוד תודה אחרי שליחת טופס' }],
      samplesPerTemplate: 0,
    }), context).join('\n');
    expect(problems).toMatch(/אין תבנית \/portfolio\/\[slug\]/);
    expect(problems).toMatch(/אינה כתובת באתר/);
    expect(problems).toMatch(/samplesPerTemplate/);
  });

  it('applies an exception only where it says, and not after its date', () => {
    const list = [
      { ...exception, reviewBy: '2999-01-01' },
      { rule: 'region', reason: 'everywhere, until reviewed', reviewBy: '2999-01-01' },
      { rule: 'image-alt', paths: ['/contact'], reason: 'expired already', reviewBy: '2000-01-01' },
    ];
    expect(exceptionsFor('/blog/first-post', list).map((item) => item.rule)).toEqual(['color-contrast', 'region']);
    expect(exceptionsFor('/services', list).map((item) => item.rule)).toEqual(['region']);
    expect(exceptionsFor('/contact', list).map((item) => item.rule)).toEqual(['region']);
  });

  it('reads WCAG success criteria from axe tags', () => {
    expect(criteriaOf(['cat.color', 'wcag2aa', 'wcag143', 'wcag1410', 'best-practice'])).toEqual(['1.4.3', '1.4.10']);
  });
});

describe('edge-case content comes from the content types', () => {
  const id = (n: number) => `ent_${n.toString(16).padStart(32, '0')}`;
  const context = { mediaId: 'med_0123456789abcdef', targets: () => [id(1), id(2), id(3), id(4)] };
  /** This site's types, which the browser suite fills, and the reference site's, which cover every field kind the example uses. */
  const SITES = [siteContentTypes, contentTypes];

  it('covers every collection type with pages of its own', () => {
    for (const types of SITES) {
      expect(fixtureTypes(types).map((definition) => definition.name).sort())
        .toEqual(types.filter((definition) => definition.kind === 'collection' && definition.route).map((definition) => definition.name).sort());
    }
  });

  it('writes a rich and a minimal entry that each pass the type\'s own schema', () => {
    for (const definition of SITES.flatMap(fixtureTypes)) {
      for (const variant of ['rich', 'minimal'] as const) {
        const entry = fixtureEntry(definition, variant, context);
        const parsed = entrySchema(definition).safeParse(entry);
        expect(parsed.success, `${definition.name}/${variant}: ${parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3))}`).toBe(true);
        expect(entry.slug).toBe(FIXTURE_SLUGS[variant]);
        expect(entry.seo.noindex).toBe(true);
      }
    }
  });

  it('fills every optional field in the rich entry and none in the minimal one', () => {
    const post = contentTypes.find((definition) => definition.name === 'post')!;
    const rich = fixtureEntry(post, 'rich', context).data;
    const minimal = fixtureEntry(post, 'minimal', context).data;
    expect(rich.cover).toBe(context.mediaId);
    expect(rich.categories).toHaveLength(3);
    expect(String(rich.body)).toMatch(/\| --- \|/);
    expect(minimal.cover).toBeNull();
    expect(minimal.categories).toEqual([]);
  });

  it('says on its face that it is test content', () => {
    for (const definition of SITES.flatMap(fixtureTypes)) {
      expect(fixtureEntry(definition, 'rich', context).title).toMatch(/^תוכן בדיקה/);
      expect(fixtureEntry(definition, 'minimal', context).title).toMatch(/^תוכן בדיקה/);
    }
  });

  it('draws a real PNG for the image fields, which the upload guard accepts', () => {
    const png = placeholderPng(64, 36);
    expect(sniffMime(png)).toBe('image/png');
    expect(imageDimensions(png, 'image/png')).toEqual({ width: 64, height: 36 });
  });
});

describe('the inventory the browser suite reads', () => {
  beforeAll(async () => {
    await ensureSchemas();
  });
  afterAll(() => {
    delete process.env.QA_FIXTURES;
    resetEnvCache();
  });

  it('does not exist unless QA fixtures are on', async () => {
    process.env.QA_FIXTURES = 'off';
    resetEnvCache();
    expect((await inventory()).status).toBe(404);
  });

  it('lists published pages, hidden ones included, with the types and forms', async () => {
    process.env.QA_FIXTURES = 'on';
    resetEnvCache();
    const page = contentTypes.find((definition) => definition.name === 'page')!;
    const data = fixtureEntry(page, 'minimal', { mediaId: null, targets: () => [] }).data;
    const hidden = await createEntry('page', { slug: 'inventory-hidden', title: 'עמוד מוסתר', data, seo: { noindex: true } }, SYSTEM_ACTOR);
    await publishEntry(hidden.id, SYSTEM_ACTOR);
    await createEntry('page', { slug: 'inventory-draft', title: 'טיוטה', data }, SYSTEM_ACTOR);

    const response = await inventory();
    expect(response.status).toBe(200);
    const body = await response.json() as { entries: Array<{ path: string }>; types: Array<{ name: string; fieldKinds: string[] }>; forms: string[]; staticRoutes: string[] };
    const paths = body.entries.map((entry) => entry.path);
    expect(paths).toContain('/inventory-hidden');
    expect(paths).not.toContain('/inventory-draft');
    expect(body.types.map((type) => type.name).sort()).toEqual(allContentTypes().map((type) => type.name).sort());
    expect(body.forms).toContain('contact');
    expect(body.staticRoutes).toContain('/accessibility');
  });
});
