import { expect, test } from '@playwright/test';
import { audit } from './helpers/axe';
import { checkFormErrors, exerciseTrigger, findForms, findTriggers, fixedLayersHeld, keyboardWalk } from './helpers/interactions';

/**
 * THE CHECKS CAN FAIL.
 *
 * A check that finds nothing and a check that looks for nothing pass the
 * same way. This page is built with one known defect for each automated
 * check, and each check must name its defect. If a helper is changed so that
 * it stops seeing, this fails — not a site that quietly stopped being checked.
 *
 * Runs on a page of its own (no server needed), once, on the desktop project.
 * Its scans are not attached, so they never reach the accessibility report.
 */

const BROKEN = `<!doctype html>
<html lang="he" dir="rtl"><head><title>בדיקה עצמית</title>
<style>
  :focus { outline: 2px solid black; }
  #no-ring:focus { outline: none; }
  .hidden { display: none; }
</style></head>
<body>
  <a href="#main">דילוג לתוכן הראשי</a>
  <button id="no-ring" type="button">כפתור בלי טבעת פוקוס</button>
  <main id="main">
    <h1>דף עם ליקויים ידועים</h1>
    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">
    <button id="disclosure" type="button" aria-expanded="false" aria-controls="panel">פתיחת המידע</button>
    <div id="panel" class="hidden">מידע נוסף</div>
    <div id="bar" style="backdrop-filter: blur(8px)">
      <button id="menu-button" type="button" aria-expanded="false" aria-controls="menu">פתיחת התפריט</button>
      <nav id="menu" class="hidden" style="position: fixed; inset: 0" aria-label="תפריט"><a href="#main">ראשי</a></nav>
    </div>
    <form id="form" novalidate>
      <label for="name">שם</label>
      <input id="name" name="name" required>
      <span id="name-error"></span>
      <button type="submit">שליחה</button>
    </form>
    <div id="trap" tabindex="0">מלכודת מקלדת</div>
  </main>
  <div id="wrapper" style="transform: translateY(0)"><div id="dock" style="position: fixed; bottom: 0">שכבה צפה</div></div>
  <script>
    // Opens the panel but never says so: aria-expanded stays "false".
    document.getElementById('disclosure').addEventListener('click', () => document.getElementById('panel').classList.toggle('hidden'));
    // Opens and says so — but the blurred bar around it holds the full-screen menu to the bar's own size.
    document.getElementById('menu-button').addEventListener('click', (event) => {
      const open = event.currentTarget.getAttribute('aria-expanded') !== 'true';
      event.currentTarget.setAttribute('aria-expanded', String(open));
      document.getElementById('menu').classList.toggle('hidden', !open);
    });
    // Marks the field invalid, but the error is not linked, focused or announced.
    document.getElementById('form').addEventListener('submit', (event) => {
      event.preventDefault();
      document.getElementById('name').setAttribute('aria-invalid', 'true');
      document.getElementById('name-error').textContent = 'צריך למלא שם';
    });
    // Keeps focus: Tab does nothing here.
    document.getElementById('trap').addEventListener('keydown', (event) => { if (event.key === 'Tab') event.preventDefault(); });
  </script>
</body></html>`;

test.describe('the automated checks see what they are for', () => {
  test.skip(({ isMobile }) => isMobile, 'once, on desktop');

  test.beforeEach(async ({ page }) => {
    await page.setContent(BROKEN);
  });

  test('axe names a missing alt text', async ({ page }, testInfo) => {
    const { violations } = await audit(page, testInfo, 'self-test', { attach: false });
    expect(violations.join('\n')).toContain('image-alt');
  });

  test('an accepted exception moves a violation out of the failures, inside its selector only', async ({ page }, testInfo) => {
    const exception = { rule: 'image-alt', reason: 'self-test: a known image without alt', reviewBy: '2999-01-01' };
    let result = await audit(page, testInfo, 'self-test', { attach: false, exceptions: [{ ...exception, selector: 'main' }] });
    expect(result.violations.join('\n')).not.toContain('image-alt');
    expect(result.record.accepted.map((rule) => rule.id)).toEqual(['image-alt']);
    result = await audit(page, testInfo, 'self-test', { attach: false, exceptions: [{ ...exception, selector: 'header' }] });
    expect(result.violations.join('\n')).toContain('image-alt');
    result = await audit(page, testInfo, 'self-test', { attach: false, exceptions: [{ ...exception, reviewBy: '2000-01-01' }] });
    expect(result.violations.join('\n')).toContain('image-alt');
  });

  test('the keyboard walk names a missing focus ring and a trap', async ({ page }) => {
    const walk = await keyboardWalk(page);
    expect(walk.first?.skipTarget).toBe('main');
    expect(walk.problems.join('\n')).toMatch(/no visible focus ring on button "כפתור בלי טבעת פוקוס"/);
    expect(walk.problems.join('\n')).toMatch(/focus is stuck on div "מלכודת מקלדת"/);
  });

  test('the disclosure check names an aria-expanded that does not follow', async ({ page }, testInfo) => {
    const [trigger] = await findTriggers(page);
    expect(trigger?.key).toBe('controls #panel');
    const { problems } = await exerciseTrigger(page, testInfo, trigger!, 'self-test', { attach: false });
    expect(problems.join('\n')).toMatch(/aria-expanded did not become true/);
  });

  test('the open check names a full-screen menu held inside a blurred bar', async ({ page }, testInfo) => {
    const trigger = (await findTriggers(page)).find((item) => item.key === 'controls #menu');
    expect(trigger).toBeTruthy();
    const { problems } = await exerciseTrigger(page, testInfo, trigger!, 'self-test', { attach: false });
    expect(problems).toEqual(['"פתיחת התפריט" opened <nav id="menu">, which is position: fixed but is placed inside <div id="bar"> (backdrop-filter: blur(8px)) instead of on the screen']);
  });

  test('the page check names a floating layer held inside a transformed wrapper, and nothing hidden', async ({ page }) => {
    expect(await fixedLayersHeld(page)).toEqual(['<div id="dock"> is position: fixed but is placed inside <div id="wrapper"> (transform: matrix(1, 0, 0, 1, 0, 0)) instead of on the screen']);
  });

  test('the form check names an error that is not linked, focused or announced', async ({ page }, testInfo) => {
    const [form] = await findForms(page);
    expect(form?.required).toBe(1);
    const { problems } = await checkFormErrors(page, testInfo, form!, 'self-test', { attach: false });
    expect(problems.join('\n')).toMatch(/not linked to the field/);
    expect(problems.join('\n')).toMatch(/neither focused nor announced/);
  });
});
