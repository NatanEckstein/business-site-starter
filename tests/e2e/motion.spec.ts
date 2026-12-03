import { expect, test, type Page } from '@playwright/test';
import { PREFERENCES_KEY } from './helpers/interactions';

/**
 * SCRIPT-DRIVEN MOTION STOPS WHEREVER THE VISITOR STOPS IT.
 *
 * CSS stops every animation by itself when the toolbar or the system asks; a
 * component that moves with script — a rotating gallery, a counter — has to
 * ask, and keep asking while the page is open. The guidance once said to
 * listen for the toolbar's `site:a11y` event, which fires only for the toolbar
 * in this tab: a gallery built that way kept rotating after the visitor stopped
 * motion in another tab of the site, or in the system's settings (issue 34).
 * `useMotionReduced()` (`@core/a11y/useMotionReduced`) follows all three, and
 * the probe at `/qa/motion` uses it the way the guidance tells a site to.
 *
 * A fake clock moves the rotation on, so nothing waits in real time. Needs
 * the test pages (`QA_FIXTURES=on`, as in CI); without them the page is a 404
 * and the tests skip.
 */

const ROTATE_EVERY_MS = 5000;

test.skip(({ isMobile }) => isMobile, 'once, on desktop: the rule does not depend on the device');

async function openProbe(page: Page): Promise<void> {
  await page.clock.install();
  const response = await page.goto('/qa/motion');
  test.skip(response?.status() === 404, 'set QA_FIXTURES=on for the test pages');
  await expect(page.locator('[data-qa-rotating="ready"]')).toBeVisible();
  // From here, time moves only when the test moves it.
  await page.clock.pauseAt(Date.now() + 60_000);
}

const position = (page: Page) => page.locator('[data-qa-position]');

/** The probe rotates: the item after `ROTATE_EVERY_MS` is the next one. */
async function expectRotating(page: Page): Promise<void> {
  const before = await position(page).textContent();
  await page.clock.runFor(ROTATE_EVERY_MS);
  await expect(position(page)).not.toHaveText(before ?? '');
}

/** The probe stands still, however long the visitor waits. */
async function expectStill(page: Page): Promise<void> {
  const before = await position(page).textContent();
  await page.clock.runFor(ROTATE_EVERY_MS * 4);
  await expect(position(page)).toHaveText(before ?? '');
}

/**
 * The probe heard that motion is stopped — its own pause control goes, since
 * nothing moves — and then stands still. Waiting for the first before moving
 * the clock keeps the check from racing the render.
 */
async function expectStopped(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'עצירת ההחלפה' })).toHaveCount(0);
  await expectStill(page);
}

async function stopMotionWithToolbar(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'התאמות נגישות' }).first().click();
  const motion = page.getByRole('button', { name: /עצירת אנימציות/ });
  await motion.click();
  await expect(motion).toHaveAttribute('aria-pressed', 'true');
}

test('the toolbar in this tab stops it', async ({ page }) => {
  await openProbe(page);
  await expectRotating(page);
  await stopMotionWithToolbar(page);
  await expectStopped(page);
});

test('the toolbar in another tab of the site stops it', async ({ page, context }) => {
  await openProbe(page);
  await expectRotating(page);

  const other = await context.newPage();
  await other.goto('/qa/motion');
  await other.evaluate((key) => localStorage.setItem(key, JSON.stringify({ motion: true })), PREFERENCES_KEY);
  // The first tab hears it as a `storage` event: the attribute CSS reads...
  await expect(page.locator('html')).toHaveAttribute('data-a11y-motion', '');
  // ...and the script stops too, which is what the site:a11y event alone missed.
  await expectStopped(page);
  await other.close();
});

test('the system setting, changed while the page is open, stops it', async ({ page }) => {
  await openProbe(page);
  await expectRotating(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expectStopped(page);
});

test('with motion stopped there is no pause control to look for, and moving by hand still works', async ({ page }) => {
  await openProbe(page);
  await expect(page.getByRole('button', { name: 'עצירת ההחלפה' })).toBeVisible();
  await stopMotionWithToolbar(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'עצירת ההחלפה' })).toHaveCount(0);
  const before = await position(page).textContent();
  await page.getByRole('button', { name: 'הבא' }).click();
  await expect(position(page)).not.toHaveText(before ?? '');
});

test('its own control stops it, while motion is allowed', async ({ page }) => {
  await openProbe(page);
  await page.getByRole('button', { name: 'עצירת ההחלפה' }).click();
  // The pointer and the focus are on the control: move both away, so only the
  // control is what holds it.
  await page.mouse.move(0, 0);
  await page.locator('h1').click();
  await expectStill(page);
  await page.getByRole('button', { name: 'המשך ההחלפה' }).click();
  await page.mouse.move(0, 0);
  await page.locator('h1').click();
  await expectRotating(page);
});
