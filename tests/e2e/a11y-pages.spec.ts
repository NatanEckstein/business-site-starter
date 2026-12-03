import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { audit, report, settle } from './helpers/axe';
import { NOT_FOUND_TEMPLATE, pageTemplates, type Discovery, type TemplateCoverage } from './helpers/discovery';
import { ALL_ON, keyboardWalk, overflow, setPreferences, siteDiscovery } from './helpers/interactions';

/**
 * EVERY PAGE TEMPLATE OF THE SITE, CHECKED IN A REAL BROWSER.
 *
 * There is no list of pages here. Each `page.tsx` under `src/app/(site)` is a
 * template, read from the file system when this file loads, and gets the
 * tests below; the addresses to test come from discovery
 * (`helpers/discovery.ts`): a few chosen to cover each template's variety,
 * or every one with `A11Y_FULL_SCAN=1`. Add a page file and it is checked;
 * add a content type and its pages are checked.
 *
 * For each template, on desktop and on a phone:
 *   1. axe-core, WCAG 2.0–2.2 A/AA plus the enforced best practices, on every
 *      sample, as designed;
 *   2. the same with every toolbar adjustment on (200% text… high contrast);
 *   3. the keyboard: a skip link first, a focus ring on every stop, none
 *      hidden under the header or a floating button, nothing that traps
 *      focus, every visible control reachable;
 *   4. reflow: no sideways scrolling at 320px (1.4.10), nor with the text at
 *      150% and text spacing on (1.4.4, 1.4.12).
 *
 * What a person still has to look at is in docs/ACCESSIBILITY-TESTING.md and
 * in the review pack (`npm run a11y:review`).
 */

const templates = [...pageTemplates(), NOT_FOUND_TEMPLATE];

async function coverageOf(pattern: string, baseURL: string | undefined): Promise<{ discovery: Discovery; template: TemplateCoverage }> {
  const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
  const template = discovery.templates.find((item) => item.pattern === pattern)!;
  return { discovery, template };
}

/** Skip the test, saying why, when a template has nothing to scan. The coverage test fails for it. */
function requireSamples(template: TemplateCoverage) {
  test.skip(template.status === 'skipped', `skipped in src/site/accessibility-checks.ts: ${template.skipReason}`);
  test.skip(template.status === 'empty', `nothing found that uses ${template.pattern} — see "every page template has something to scan"`);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await settle(page);
}

test('discovery: every page template has something to scan', async ({ baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'once per run; discovery does not depend on the device');
  const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
  await testInfo.attach('a11y-coverage', { body: JSON.stringify(discovery), contentType: 'application/json' });
  const empty = discovery.templates.filter((template) => template.status === 'empty');
  expect(empty.map((template) => `${template.pattern} (${template.file})`), [
    'These page templates exist but nothing on the site uses them, so they were not checked.',
    'Publish an entry that uses each one, run `npm run qa:fixtures` (test databases only),',
    'add an address to extraPaths, or — with the reason — to skipTemplates in src/site/accessibility-checks.ts.',
  ].join('\n')).toEqual([]);
  expect(discovery.broken, 'Links on the site lead to pages that answer with an error').toEqual([]);
});

for (const { pattern } of templates) {
  test.describe(`template ${pattern}`, () => {
    test('passes axe as designed', async ({ page, baseURL }, testInfo) => {
      const { template } = await coverageOf(pattern, baseURL);
      requireSamples(template);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const sample of template.samples) {
        testInfo.setTimeout(testInfo.timeout + 15_000);
        await test.step(`${sample.path} — ${sample.reason}`, async () => {
          await open(page, sample.path);
          const { violations } = await audit(page, testInfo, `${sample.path} (${testInfo.project.name})`, { state: 'as designed' });
          expect.soft(violations, report(sample.path, violations)).toEqual([]);
        });
      }
    });

    test('passes axe with every adjustment on', async ({ page, baseURL }, testInfo) => {
      const { template } = await coverageOf(pattern, baseURL);
      requireSamples(template);
      const path = template.samples[0]!.path;
      await page.goto('/');
      await setPreferences(page, ALL_ON);
      await open(page, path);
      expect(await page.evaluate(() => document.documentElement.getAttribute('data-a11y-text'))).toBe(String(ALL_ON.text));
      const { violations } = await audit(page, testInfo, `${path} with every adjustment on (${testInfo.project.name})`, { state: 'every adjustment on' });
      expect(violations, report(`${path} with every adjustment on`, violations)).toEqual([]);
    });

    test('works with the keyboard', async ({ page, baseURL }, testInfo) => {
      const { template } = await coverageOf(pattern, baseURL);
      requireSamples(template);
      for (const sample of template.samples.slice(0, 2)) {
        testInfo.setTimeout(testInfo.timeout + 15_000);
        await test.step(sample.path, async () => {
          await open(page, sample.path);
          const walk = await keyboardWalk(page);
          annotateWalk(testInfo, sample.path, walk);
          expect.soft(walk.first?.skipTarget, `${sample.path}: the first Tab stop should be a skip link (2.4.1), found ${walk.first?.name}`).toBeTruthy();
          expect.soft(walk.first?.targetExists, `${sample.path}: the skip link's target #${walk.first?.skipTarget} does not exist`).toBe(true);
          expect.soft(walk.stops, `${sample.path}: hardly anything takes focus`).toBeGreaterThan(3);
          expect.soft(walk.problems, sample.path).toEqual([]);
        });
      }
    });

    test('reflows at 320px and with enlarged, spaced text', async ({ page, baseURL }, testInfo) => {
      const { template } = await coverageOf(pattern, baseURL);
      requireSamples(template);
      testInfo.setTimeout(testInfo.timeout + template.samples.length * 10_000);
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ width: 320, height: 720 });
      for (const sample of template.samples) {
        await open(page, sample.path);
        expect.soft(await overflow(page), `${sample.path} scrolls sideways at 320px (1.4.10)`).toBeLessThanOrEqual(0);
      }
      await page.setViewportSize(viewport);
      await setPreferences(page, { text: 3, spacing: true, font: true });
      for (const sample of template.samples) {
        await open(page, sample.path);
        expect.soft(await overflow(page), `${sample.path} scrolls sideways with text at 150% and text spacing on (1.4.4, 1.4.12)`).toBeLessThanOrEqual(0);
      }
    });
  });
}

test('extra addresses from accessibility-checks.ts pass axe', async ({ page, baseURL }, testInfo) => {
  const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
  test.skip(discovery.extra.length === 0, 'no extraPaths in src/site/accessibility-checks.ts');
  for (const sample of discovery.extra) {
    testInfo.setTimeout(testInfo.timeout + 15_000);
    await test.step(`${sample.path} — ${sample.reason}`, async () => {
      await open(page, sample.path);
      const { violations } = await audit(page, testInfo, `${sample.path} (${testInfo.project.name})`);
      expect.soft(violations, report(sample.path, violations)).toEqual([]);
    });
  }
});

function annotateWalk(testInfo: TestInfo, path: string, walk: Awaited<ReturnType<typeof keyboardWalk>>) {
  if (!walk.complete) {
    testInfo.annotations.push({ type: 'needs manual review', description: `${path}: the keyboard walk stopped after ${walk.stops} stops; controls further down were not checked for reachability` });
  }
}
