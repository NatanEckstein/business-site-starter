import { expect, test, type Page } from '@playwright/test';
import { audit, report, settle } from './helpers/axe';
import { matchTemplate, pageTemplates } from './helpers/discovery';
import { siteDiscovery } from './helpers/interactions';

/**
 * THE ADMIN, CHECKED IN PROPORTION TO ITS USE.
 *
 * The admin is used by the owner and whoever they hand it to, mostly on a
 * computer. So it gets a basic, cheap check rather than the public site's
 * full treatment: one scan of each admin screen — found from the admin's own
 * navigation and matched to the screen files under `src/app/admin`, so a new
 * screen is covered by itself — plus the editor with its errors showing.
 * Desktop only; no toolbar states, no reflow sweep.
 *
 * The bar: every WCAG 2.0–2.2 A/AA violation fails. Best-practice findings
 * are advice in the report. The sign-in screen is the exception — anyone can
 * reach it — and is held to the public site's bar.
 *
 * Needs E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (as in CI); without them only
 * the sign-in screen is checked.
 */

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? '';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? '';
const SCREENS = pageTemplates('src/app/admin', '/admin');

test.skip(({ isMobile }) => isMobile, 'the admin is checked on desktop, where it is used');

async function login(page: Page) {
  await page.goto('/admin/login');
  await page.getByLabel('מייל').fill(ADMIN_EMAIL);
  await page.getByLabel('סיסמה').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForURL((url) => url.pathname.startsWith('/admin') && !url.pathname.startsWith('/admin/login'));
}

/** Admin links on the current page, as paths without query or fragment. */
const adminLinks = (page: Page) => page.locator('a[href^="/admin"]').evaluateAll((links) =>
  [...new Set(links.map((link) => new URL((link as HTMLAnchorElement).href).pathname.replace(/\/+$/, '')))]);

test('the sign-in screen passes axe, with an error showing too', async ({ page }, testInfo) => {
  await page.goto('/admin/login');
  await settle(page);
  let result = await audit(page, testInfo, '/admin/login', { area: 'site', state: 'as designed' });
  expect.soft(result.violations, report('/admin/login', result.violations)).toEqual([]);

  await page.getByLabel('מייל').fill('nobody@example.com');
  await page.getByLabel('סיסמה').fill('not-the-password');
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForLoadState('networkidle');
  result = await audit(page, testInfo, '/admin/login with a refused sign-in', { area: 'site', state: 'sign-in refused' });
  expect(result.violations, report('/admin/login with a refused sign-in', result.violations)).toEqual([]);
});

test.describe('signed in', () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, 'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to check the admin screens');

  test('every admin screen passes axe (WCAG A/AA)', async ({ page, baseURL }, testInfo) => {
    const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
    // The editor of the type with the most kinds of field shows the most of the admin's controls.
    const richest = [...(discovery.inventory?.types ?? [])].sort((a, b) => b.fieldKinds.length - a.fieldKinds.length)[0]?.name;

    await login(page);
    const chosen = new Map<string, string>();
    // The richest type's list first, so the editor opened from it is that type's.
    const queue = [...(richest ? [`/admin/content/${richest}`, `/admin/content/${richest}/new`] : []), '/admin'];
    const visited = new Set<string>();
    while (queue.length && visited.size < 60) {
      const path = queue.shift()!;
      if (visited.has(path)) continue;
      visited.add(path);
      const screen = matchTemplate(path, SCREENS);
      if (!screen || screen.pattern === '/admin/login' || chosen.has(screen.pattern)) continue;
      chosen.set(screen.pattern, path);
      testInfo.setTimeout(testInfo.timeout + 15_000);
      await test.step(`${screen.pattern}: ${path}`, async () => {
        await page.goto(path);
        await settle(page);
        const { violations } = await audit(page, testInfo, `${path} (admin)`, { area: 'admin', state: 'as designed' });
        expect.soft(violations, report(path, violations)).toEqual([]);
        for (const link of await adminLinks(page)) if (!visited.has(link)) queue.push(link);
      });
    }

    const missed = SCREENS.filter((screen) => screen.pattern !== '/admin/login' && !chosen.has(screen.pattern)).map((screen) => screen.pattern);
    if (missed.length) testInfo.annotations.push({ type: 'needs manual review', description: `admin screens with nothing to open in this database: ${missed.join(', ')}` });
    expect(chosen.size, 'the admin crawl found almost nothing').toBeGreaterThan(5);
  });

  test('the editor says what is missing, at the field, and passes axe while it does', async ({ page, baseURL }, testInfo) => {
    const discovery = await siteDiscovery(baseURL ?? 'http://127.0.0.1:3000');
    const type = discovery.inventory?.types.find((item) => item.kind === 'collection')?.name ?? 'page';
    await login(page);
    await page.goto(`/admin/content/${type}/new`);
    await settle(page);
    const title = page.locator('#entry-title');
    await title.fill('x');
    await title.fill('');
    await page.getByRole('button', { name: 'שמירת טיוטה' }).click();
    await expect(page.locator('[aria-invalid="true"]').first()).toBeVisible({ timeout: 10_000 });

    const unlinked = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[aria-invalid="true"]')]
      .filter((el) => !(el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
        .some((id) => (document.getElementById(id)?.textContent ?? '').trim().length > 0))
      .map((el) => el.id || el.getAttribute('name') || el.tagName.toLowerCase()));
    expect.soft(unlinked, 'fields marked invalid without their error linked (aria-describedby)').toEqual([]);

    const { violations } = await audit(page, testInfo, `/admin/content/${type}/new with errors (admin)`, { area: 'admin', state: 'errors shown' });
    expect(violations, report(`/admin/content/${type}/new with errors`, violations)).toEqual([]);
  });

  /**
   * An image is meaningful (a description is required) or decorative (none,
   * on purpose). The library refuses the first without a description, at the
   * field, and never reports the second as missing one.
   */
  test('an image is uploaded as meaningful with a description, or decorative without one', async ({ page }, testInfo) => {
    // A complete 1×1 PNG: the upload is real, not intercepted.
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001'
      + '0d0a2db40000000049454e44ae426082',
      'hex',
    );
    const name = `ornament-${Date.now()}.png`;
    await login(page);
    await page.goto('/admin/media');
    await settle(page);
    const description = page.getByLabel('תיאור חלופי לתמונה (Alt text)');

    await page.locator('#media-upload').setInputFiles({ name, mimeType: 'image/png', buffer: png });
    await expect(page.getByText('לתמונה בעלת משמעות נדרש תיאור חלופי')).toBeVisible();
    await expect(description).toBeFocused();
    await expect(description).toHaveAttribute('aria-invalid', 'true');
    const { violations } = await audit(page, testInfo, '/admin/media with a description missing (admin)', { area: 'admin', state: 'errors shown' });
    expect.soft(violations, report('/admin/media with a description missing', violations)).toEqual([]);

    await page.getByRole('radio', { name: /תמונה קישוטית/ }).check();
    await expect(description).toHaveCount(0);
    await page.locator('#media-upload').setInputFiles({ name, mimeType: 'image/png', buffer: png });
    await expect(page.getByText('התמונה הועלתה.')).toBeVisible();
    const tile = page.getByRole('button', { name: new RegExp(name.replace('.', '\\.')) });
    await expect(tile.getByText('תמונה קישוטית')).toBeVisible();
    await expect(tile.getByText('חסר תיאור חלופי')).toHaveCount(0);
  });
});
