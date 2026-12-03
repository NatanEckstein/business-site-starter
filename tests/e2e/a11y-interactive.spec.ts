import { expect, test, type Page } from '@playwright/test';
import { report, settle } from './helpers/axe';
import type { Discovery } from './helpers/discovery';
import { checkFormErrors, checkTablists, exerciseTrigger, findForms, findTriggers, fixedLayersHeld, siteDiscovery } from './helpers/interactions';

/**
 * THE PARTS OF THE SITE THAT CHANGE WHEN USED.
 *
 * Found by role and attribute on the pages discovery chose, not by this
 * site's names, so a component a site adds is exercised by itself:
 *
 *   • every disclosure, menu button and dialog trigger (aria-expanded,
 *     aria-haspopup, <summary>) is opened, the page is scanned open, and it
 *     is closed again — a dialog must take focus, close on Escape and give
 *     focus back; each is exercised once, wherever it first appears;
 *   • every `position: fixed` part — of what a trigger opened, and of each
 *     page as it is (the floating dock) — is placed on the screen, not held
 *     inside an ancestor by a transform, filter or backdrop-filter;
 *   • every form is sent empty: nothing may be sent, each missing field is
 *     marked and its error linked to it, and the errors are focused or
 *     announced — then the page is scanned with the errors showing. Forms
 *     declared in `src/site/forms.ts` but placed on no page are opened on
 *     their test page (`/qa/forms/<key>`, test environments only);
 *   • every tab list follows the ARIA keyboard pattern.
 *
 * The phone project sees the phone's components (the mobile menu), the
 * desktop project the desktop's.
 */

/** The first sample of every template, then the extra addresses: one page per layout. */
function layouts(discovery: Discovery): string[] {
  const paths = discovery.templates.flatMap((template) => template.samples.slice(0, 1).map((sample) => sample.path));
  return [...new Set([...paths, ...discovery.extra.map((sample) => sample.path)])];
}

async function open(page: Page, path: string) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(path);
  await settle(page);
}

test('every disclosure, menu and dialog opens, passes axe open, and closes', async ({ page, baseURL }, testInfo) => {
  const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
  const seen = new Map<string, string>();
  for (const path of layouts(discovery)) {
    testInfo.setTimeout(testInfo.timeout + 10_000);
    await open(page, path);
    for (const trigger of await findTriggers(page)) {
      if (seen.has(trigger.key)) continue;
      seen.set(trigger.key, path);
      testInfo.setTimeout(testInfo.timeout + 20_000);
      await test.step(`${path}: "${trigger.name}"`, async () => {
        await open(page, path);
        const { problems, scan } = await exerciseTrigger(page, testInfo, trigger, path);
        expect.soft(scan.violations, report(`${path} with "${trigger.name}" open`, scan.violations)).toEqual([]);
        expect.soft(problems, `${path}: "${trigger.name}"`).toEqual([]);
      });
    }
  }
  testInfo.annotations.push({ type: 'exercised', description: [...seen].map(([key, path]) => `${key} (${path})`).join('; ') });
  // The accessibility toolbar alone is one; finding none means the search is broken.
  expect(seen.size, 'no disclosure, menu or dialog was found on any page').toBeGreaterThan(0);
});

test('every fixed layer is placed on the screen', async ({ page, baseURL }) => {
  const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
  for (const path of layouts(discovery)) {
    await open(page, path);
    expect.soft(await fixedLayersHeld(page), path).toEqual([]);
  }
});

test('every form says what is missing, where, and passes axe while it does', async ({ page, baseURL }, testInfo) => {
  const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
  const checked = new Set<string>();
  const places: Array<{ path: string; standalone: boolean }> = layouts(discovery).map((path) => ({ path, standalone: false }));
  // The reference form of every field kind is covered in depth by forms.spec.ts.
  for (const key of discovery.inventory?.forms ?? []) if (key !== 'qa-reference') places.push({ path: `/qa/forms/${key}`, standalone: true });

  for (const { path, standalone } of places) {
    testInfo.setTimeout(testInfo.timeout + 10_000);
    await open(page, path);
    for (const form of await findForms(page)) {
      if (checked.has(form.key)) continue;
      if (standalone && !path.endsWith(`/${form.key}`)) continue;
      checked.add(form.key);
      testInfo.setTimeout(testInfo.timeout + 20_000);
      await test.step(`${path}: ${form.key}`, async () => {
        await open(page, path);
        const { problems, notes, scan } = await checkFormErrors(page, testInfo, form, path);
        for (const note of notes) testInfo.annotations.push({ type: 'needs manual review', description: `${path}: ${note}` });
        if (scan) expect.soft(scan.violations, report(`${path}, ${form.key} with errors`, scan.violations)).toEqual([]);
        expect.soft(problems, `${path}: ${form.key}`).toEqual([]);
      });
    }
  }
  testInfo.annotations.push({ type: 'exercised', description: `forms: ${[...checked].join(', ') || 'none'}` });
  if (discovery.inventory) {
    const declared = discovery.inventory.forms.filter((key) => key !== 'qa-reference');
    expect([...declared].filter((key) => !checked.has(key)), 'declared forms that could not be opened anywhere').toEqual([]);
  }
});

test('every tab list moves with the arrow keys and controls its panels', async ({ page, baseURL }, testInfo) => {
  const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
  let lists = 0;
  for (const path of layouts(discovery)) {
    testInfo.setTimeout(testInfo.timeout + 10_000);
    await open(page, path);
    const count = await page.locator('[role="tablist"]:visible').count();
    if (!count) continue;
    lists += count;
    expect.soft(await checkTablists(page), path).toEqual([]);
  }
  testInfo.annotations.push({ type: 'exercised', description: `${lists} tab list(s)` });
});
