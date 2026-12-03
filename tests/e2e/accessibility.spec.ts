import { expect, test, type Page } from '@playwright/test';
import { audit, report, settle } from './helpers/axe';
import { PREFERENCES_KEY, setPreferences } from './helpers/interactions';

/**
 * THE ACCESSIBILITY TOOLBAR AND THE KEYBOARD PATH, CHECKED IN A REAL BROWSER.
 *
 * Runs on the desktop and the mobile project. The pages themselves — every
 * template, as designed and with every adjustment on, keyboard and reflow —
 * are checked by `a11y-pages.spec.ts`, which finds them by itself; the menus,
 * dialogs and forms by `a11y-interactive.spec.ts`. This file proves the parts
 * every site shares:
 *   1. the toolbar panel itself and the system's high-contrast request pass
 *      axe-core;
 *   2. the keyboard path: the toolbar shortcut is the second stop, the panel
 *      traps focus and gives it back, forced colours keep the focus ring;
 *   3. the toolbar: each switch on its own and all together, text size to
 *      both ends, persistence across pages and reloads before the first
 *      paint, reset back to the design style for style, the system's own
 *      motion and contrast preferences, and no CSP violation throughout;
 *   4. the mobile menu and form errors with adjustments on.
 *
 * What it cannot prove — whether alt text describes the image, whether a
 * screen reader's reading order makes sense, whether an animation is too much
 * — is the manual tier in docs/ACCESSIBILITY-TESTING.md.
 */

const KEY = PREFERENCES_KEY;

const htmlAttributes = (page: Page) => page.evaluate(() =>
  Object.fromEntries([...document.documentElement.attributes].filter((a) => a.name.startsWith('data-a11y-')).map((a) => [a.name, a.value])));

/**
 * Every element's computed style in the viewport, as one comparable record.
 * A toolbar adjustment that a reset forgot to undo — a class, an attribute, a
 * custom property, a stylesheet rule still matching — changes at least one
 * of these values.
 */
const computedStyles = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  const elements = [document.documentElement, ...document.querySelectorAll('body *')];
  for (const element of elements) {
    const box = element.getBoundingClientRect();
    if (box.bottom < 0 || box.top > window.innerHeight) continue;
    const style = getComputedStyle(element);
    const values: string[] = [];
    for (let i = 0; i < style.length; i += 1) {
      const name = style.item(i);
      values.push(`${name}:${style.getPropertyValue(name)}`);
    }
    out.push(`${element.tagName}#${element.id}.${element.getAttribute('class') ?? ''}{${values.join(';')}}`);
  }
  return out;
});

/**
 * The largest per-channel difference between two screenshots of the same
 * size, decoded in the page itself. Chromium can re-rasterise an anti-aliased
 * edge (a rounded border after its colour changed and changed back) one step
 * of 255 away from the first paint even when every computed style is
 * identical; a leftover adjustment differs by far more than that.
 */
async function largestPixelDifference(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(async ([first, second]) => {
    const decode = async (base64: string) => {
      // Bytes straight into a Blob: the site's CSP rightly refuses fetch() of a data: URL.
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    };
    const [x, y] = await Promise.all([decode(first), decode(second)]);
    if (x.length !== y.length) return 255;
    let largest = 0;
    for (let i = 0; i < x.length; i += 1) largest = Math.max(largest, Math.abs(x[i]! - y[i]!));
    return largest;
  }, [a.toString('base64'), b.toString('base64')] as const);
}

const panel = (page: Page) => page.locator('#a11y-panel');
const floatingButton = (page: Page) => page.locator('[data-a11y-trigger]');

async function openPanel(page: Page) {
  await floatingButton(page).click();
  await expect(panel(page)).toBeVisible();
}

// ── 1. axe ──────────────────────────────────────────────────────────────────

test.describe('axe-core: WCAG 2.2 A/AA', () => {
  test('the open toolbar panel passes, in high contrast too', async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await settle(page);
    await openPanel(page);
    let result = await audit(page, testInfo, `toolbar panel (${testInfo.project.name})`);
    expect(result.violations, report('toolbar panel', result.violations)).toEqual([]);
    await page.getByRole('button', { name: /ניגודיות גבוהה/ }).click();
    await page.getByRole('button', { name: /הדגשת קישורים/ }).click();
    result = await audit(page, testInfo, `toolbar panel, high contrast (${testInfo.project.name})`);
    expect(result.violations, report('toolbar panel in high contrast', result.violations)).toEqual([]);
  });

  test('the system asking for more contrast gets the high-contrast palette, and it passes', async ({ page }, testInfo) => {
    await page.emulateMedia({ contrast: 'more', reducedMotion: 'reduce' });
    await page.goto('/contact');
    await settle(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--c-ink').trim())).toBe('10 12 15');
    const { violations } = await audit(page, testInfo, `/contact, prefers-contrast: more (${testInfo.project.name})`);
    expect(violations, report('/contact with prefers-contrast: more', violations)).toEqual([]);
  });
});

// ── 2. Keyboard and focus ───────────────────────────────────────────────────

test.describe('keyboard and focus', () => {
  test('the toolbar is the second stop, opens on Enter, keeps focus inside and gives it back on Escape', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'דילוג לתוכן הראשי' })).toBeFocused();
    await page.keyboard.press('Tab');
    const shortcut = page.getByRole('button', { name: 'התאמות נגישות' }).first();
    await expect(shortcut).toBeFocused();
    await expect(shortcut).toBeVisible();

    await page.keyboard.press('Enter');
    await expect(panel(page)).toBeVisible();
    await expect(shortcut).toHaveAttribute('aria-expanded', 'true');
    await expect(panel(page)).toHaveAttribute('role', 'dialog');
    await expect(panel(page)).toHaveAccessibleName('התאמות נגישות');
    const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest('#a11y-panel')));
    expect(await inside()).toBe(true);
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press('Tab');
      expect(await inside(), `Tab ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await inside(), `Shift+Tab ${i + 1}`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(shortcut).toBeFocused();
    await expect(shortcut).toHaveAttribute('aria-expanded', 'false');
  });

  test('the floating button gets focus back from the close button, and a click outside closes', async ({ page }) => {
    await page.goto('/');
    await openPanel(page);
    await page.getByRole('button', { name: 'סגירת התאמות הנגישות' }).click();
    await expect(panel(page)).toBeHidden();
    await expect(floatingButton(page)).toBeFocused();
    await openPanel(page);
    await page.mouse.click(5, 5);
    await expect(panel(page)).toBeHidden();
  });

  test('the focus ring survives forced-colours mode (Windows contrast themes)', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto('/');
    const cta = page.locator('main a').first();
    await cta.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const outline = await cta.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe('none');
  });
});

// ── 3. The toolbar ──────────────────────────────────────────────────────────

test.describe('the accessibility toolbar', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const store = window as unknown as { __cspViolations: string[] };
      store.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        store.__cspViolations.push(`${event.effectiveDirective} ${event.blockedURI} ${event.sample}`);
      });
    });
  });

  const cspViolations = (page: Page) => page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations);

  test('each switch works on its own, and is announced as pressed', async ({ page }) => {
    await page.goto('/contact');
    await settle(page);
    const effects: Record<string, () => Promise<boolean>> = {
      contrast: async () => (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--c-ink').trim())) === '10 12 15',
      links: async () => page.locator('header a[href="/"]').evaluate((a) => {
        const s = getComputedStyle(a);
        return s.textDecorationLine.includes('underline') && s.outlineStyle === 'dashed';
      }),
      // A link that animates its colour on hover: its transition is what stops.
      motion: async () => page.locator('a.transition-colors').first().evaluate((a) => parseFloat(getComputedStyle(a).transitionDuration) < 0.001),
      spacing: async () => page.locator('main h1').evaluate((h) => parseFloat(getComputedStyle(h).letterSpacing) > 2),
      font: async () => page.locator('body').evaluate((b) => getComputedStyle(b).fontFamily.startsWith('Arial')),
    };
    const names: Record<string, RegExp> = {
      contrast: /ניגודיות גבוהה/, links: /הדגשת קישורים/, motion: /עצירת אנימציות/, spacing: /ריווח טקסט/, font: /גופן קריא/,
    };
    await openPanel(page);
    for (const [key, check] of Object.entries(effects)) {
      const button = page.getByRole('button', { name: names[key] });
      expect(await check(), `${key} before`).toBe(false);
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      expect(await htmlAttributes(page), key).toEqual({ [`data-a11y-${key}`]: '' });
      expect(await check(), `${key} on`).toBe(true);
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'false');
      expect(await htmlAttributes(page)).toEqual({});
      expect(await check(), `${key} off again`).toBe(false);
    }
    expect(await cspViolations(page)).toEqual([]);
  });

  test('text size grows and shrinks a step at a time, in rem, and stops at both ends', async ({ page }) => {
    await page.goto('/');
    await openPanel(page);
    const rootSize = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    const base = await rootSize();
    const larger = page.getByRole('button', { name: 'הגדלת הטקסט' });
    const smaller = page.getByRole('button', { name: 'הקטנת הטקסט' });
    const value = panel(page).locator('output');

    for (const [percent] of [[115], [130], [150], [175], [200]]) {
      await larger.click();
      await expect(value).toHaveText(`${percent}%`);
      expect(await rootSize()).toBeCloseTo((base * percent!) / 100, 0);
    }
    await expect(larger).toHaveAttribute('aria-disabled', 'true');
    // Focus stays on the button at the limit — it is aria-disabled, not
    // disabled — and pressing it again changes nothing.
    await expect(larger).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(value).toHaveText('200%');

    for (const percent of [175, 150, 130, 115, 100, 90]) {
      await smaller.click();
      await expect(value).toHaveText(`${percent}%`);
    }
    await expect(smaller).toHaveAttribute('aria-disabled', 'true');
    // Nothing is scaled with transform: the page keeps its real width.
    expect(await page.evaluate(() => getComputedStyle(document.body).transform)).toBe('none');
  });

  test('choices survive a client-side navigation and a reload, and apply before the first paint', async ({ page }) => {
    await page.addInitScript(() => {
      requestAnimationFrame(() => {
        (window as unknown as { __firstFrame: string | null }).__firstFrame = document.documentElement.getAttribute('data-a11y-text');
      });
    });
    await page.goto('/');
    await openPanel(page);
    await page.getByRole('button', { name: 'הגדלת הטקסט' }).click();
    await page.getByRole('button', { name: /ניגודיות גבוהה/ }).click();
    await page.keyboard.press('Escape');

    await page.locator('footer').getByRole('link', { name: 'הצהרת נגישות' }).first().click();
    await expect(page).toHaveURL(/\/accessibility$/);
    expect(await htmlAttributes(page)).toEqual({ 'data-a11y-text': '1', 'data-a11y-contrast': '' });

    await page.reload();
    expect(await page.evaluate(() => (window as unknown as { __firstFrame: string | null }).__firstFrame)).toBe('1');
    expect(await htmlAttributes(page)).toEqual({ 'data-a11y-text': '1', 'data-a11y-contrast': '' });
    // The dot on the floating button says adjustments are on.
    await expect(floatingButton(page).locator('[data-a11y-indicator]')).not.toHaveAttribute('hidden');
  });

  test('reset returns the page to the design, style for style, and says so', async ({ page }) => {
    await page.goto('/');
    await settle(page);
    const before = await page.screenshot();
    const stylesBefore = await computedStyles(page);

    await openPanel(page);
    for (const name of [/ניגודיות גבוהה/, /הדגשת קישורים/, /עצירת אנימציות/, /ריווח טקסט/, /גופן קריא/]) {
      await page.getByRole('button', { name }).click();
    }
    await page.getByRole('button', { name: 'הגדלת הטקסט' }).click();
    const reset = page.getByRole('button', { name: 'איפוס כל ההתאמות' });
    await reset.click();
    await expect(panel(page).locator('[data-a11y-status]')).toHaveText(/אופסו/);
    expect(await htmlAttributes(page)).toEqual({});
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
    await expect(reset).toHaveAttribute('aria-disabled', 'true');

    // Escape hands focus back to the floating button, which then shows its
    // ring; the comparison is with the design, so the ring is set aside.
    await page.keyboard.press('Escape');
    await expect(floatingButton(page)).toBeFocused();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.mouse.move(0, 0);
    await settle(page);
    // Every computed style is exactly what it was before the toolbar was used…
    expect(await computedStyles(page)).toEqual(stylesBefore);
    // …and the page looks the same, up to Chromium's anti-aliasing noise.
    expect(await largestPixelDifference(page, before, await page.screenshot())).toBeLessThanOrEqual(2);
  });

  test('a system that asks for reduced motion has it, and the switch says so instead of offering to undo it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await openPanel(page);
    const motion = page.getByRole('button', { name: /עצירת אנימציות/ });
    await expect(motion).toHaveAttribute('aria-pressed', 'true');
    await expect(motion).toHaveAttribute('aria-disabled', 'true');
    await expect(motion).toContainText('פעיל לפי הגדרות המכשיר');
    await motion.focus();
    await page.keyboard.press('Enter');
    await expect(motion).toHaveAttribute('aria-pressed', 'true');
    expect(await htmlAttributes(page)).toEqual({});
    expect(await page.locator('a.transition-colors').first().evaluate((a) => parseFloat(getComputedStyle(a).transitionDuration))).toBeLessThan(0.001);
  });

  test('a change in one tab reaches another tab of the site', async ({ page, context }) => {
    await page.goto('/');
    const other = await context.newPage();
    await other.goto('/contact');
    await openPanel(page);
    await page.getByRole('button', { name: /גופן קריא/ }).click();
    await expect.poll(() => htmlAttributes(other)).toEqual({ 'data-a11y-font': '' });
    await other.close();
  });

  test('works with storage blocked, for the page at hand', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await openPanel(page);
    await page.getByRole('button', { name: /הדגשת קישורים/ }).click();
    expect(await htmlAttributes(page)).toEqual({ 'data-a11y-links': '' });
    expect(errors).toEqual([]);
  });
});

// ── 4. Components under stress ──────────────────────────────────────────────────

test.describe('layout with adjustments', () => {
  const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  test('the mobile menu still opens, traps focus and closes with adjustments on', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'the menu button exists on narrow screens');
    await page.goto('/');
    await setPreferences(page, { text: 4, spacing: true, links: true });
    await page.reload();
    const trigger = page.getByRole('button', { name: 'פתיחת התפריט' });
    await trigger.click();
    await expect(page.locator('#mobile-nav')).toBeVisible();
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('#mobile-nav')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#mobile-nav')).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('form errors stay readable with the text enlarged', async ({ page }) => {
    await page.goto('/');
    await setPreferences(page, { text: 4, spacing: true });
    await page.goto('/contact');
    await page.getByRole('textbox', { name: /^שם/ }).fill('בדיקה');
    await page.getByRole('textbox', { name: /^טלפון/ }).fill('050-1112222');
    await page.getByRole('button', { name: /שליחת הפנייה/ }).click();
    // Both places the error is said: the summary that takes focus, and beside the box.
    for (const error of [page.locator('#contact-problems'), page.locator('#contact-consent-error')]) {
      await expect(error).toBeVisible();
      await expect(error).toContainText('צריך לאשר את השורה הזו');
      const box = await error.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    }
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});
