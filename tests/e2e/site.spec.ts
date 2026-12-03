import { expect, test } from '@playwright/test';

/**
 * End-to-end checks against a real build. Deliberately few: they cover the
 * things unit tests cannot see — the document direction the browser actually
 * applies, the admin being closed to strangers, and the pages returning 200.
 */

test('home page renders right-to-left in Hebrew', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'he');
  await expect(page.locator('main')).toBeVisible();
});

test('security headers are present', async ({ page }) => {
  const response = await page.goto('/');
  const headers = response!.headers();
  expect(headers['content-security-policy']).toContain("object-src 'none'");
  expect(headers['content-security-policy']).toMatch(/style-src 'self' 'nonce-[^']+'(;|$)/);
  expect(headers['content-security-policy']).not.toContain("'unsafe-inline'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
});

/**
 * A style the CSP refuses does not throw: the browser drops it and the page
 * renders without it. The only reliable signal is the violation event, so the
 * pages are loaded with a listener and must produce none — including after a
 * client-side navigation, when new style elements arrive in a payload from a
 * later request with a different nonce.
 */
test('pages render under the CSP without a single violation', async ({ page }) => {
  await page.addInitScript(() => {
    const store = window as unknown as { __cspViolations: string[] };
    store.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      store.__cspViolations.push(`${event.effectiveDirective} ${event.blockedURI} ${event.sample}`);
    });
  });
  const violations = () => page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations);

  for (const path of ['/', '/contact', '/services', '/blog', '/blog/category/guides', '/about', '/definitely-not-a-page', '/admin/login']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    expect(await violations(), path).toEqual([]);
  }

  await page.goto('/');
  const link = page.locator('header a[href^="/"]:not([href="/"])').first();
  if (await link.isVisible()) {
    await link.click();
    await page.waitForLoadState('networkidle');
    expect(await violations(), 'after client-side navigation').toEqual([]);
  }
  // The design tokens are an inline style element; a refused one leaves them empty.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--c-brand-600').trim())).not.toBe('');
});

test('the admin is closed to anonymous visitors', async ({ page }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login/);
  await expect(page.getByRole('heading', { name: 'כניסה לניהול' })).toBeVisible();
});

test('the admin API refuses an unauthenticated write', async ({ request }) => {
  const response = await request.post('/api/admin/v1/content/post', { data: { title: 'x', data: {} } });
  expect(response.status()).toBe(401);
});

test('a page missing from the site returns 404', async ({ page }) => {
  const response = await page.goto('/definitely-not-a-page');
  expect(response!.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'הדף הזה לא קיים' })).toBeVisible();
});

test('robots and sitemap are served', async ({ request }) => {
  expect((await request.get('/robots.txt')).status()).toBe(200);
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  expect(await sitemap.text()).toContain('<urlset');
});

test('the contact form is reachable and keyboard-operable', async ({ page }) => {
  await page.goto('/contact');
  const name = page.getByLabel('שם');
  await expect(name).toBeVisible();
  await name.fill('בדיקה');
  await expect(page.getByRole('button', { name: /שליחת הפנייה/ })).toBeEnabled();
});

test('the skip link is the first focusable element', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'דילוג לתוכן הראשי' })).toBeFocused();
});
