import { expect, test } from '@playwright/test';

/**
 * THE JOURNEYS A CLIENT SITE IS FOR, driven through a real browser.
 *
 * The rest of the e2e suite checks what an anonymous visitor sees. These go
 * through the admin, which needs a password login — development and preview
 * only, refused in production — so they run when `E2E_ADMIN_EMAIL` and
 * `E2E_ADMIN_PASSWORD` are set and skip cleanly when they are not.
 *
 * Set `DISABLE_RATE_LIMIT=true` on the server under test: signing in once per
 * test trips the brute-force lockout, which is the limiter working.
 */

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? '';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? '';

test.describe.configure({ mode: 'serial' });
test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, 'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run the admin journeys');

async function login(page: import('@playwright/test').Page) {
  await page.goto('/admin/login');
  await page.getByLabel('מייל').fill(ADMIN_EMAIL);
  await page.getByLabel('סיסמה').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForURL((url) => url.pathname.startsWith('/admin') && !url.pathname.startsWith('/admin/login'));
}

test('a new owner can edit before setup, complete setup when ready, launch, and use the grouped navigation', async ({ page, request }) => {
  await login(page);
  // Setup is offered, never forced: signing in lands on the dashboard.
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: 'לוח בקרה' })).toBeVisible();
  const readiness = page.getByRole('region', { name: 'מוכנות להשקה' }).or(page.locator('section[aria-labelledby="launch-heading"]'));

  if (await page.getByRole('button', { name: 'השקת האתר' }).isVisible()) {
    // The example site's name ("עסק לדוגמה") counts as unset, so launch waits.
    await expect(page.getByRole('button', { name: 'השקת האתר' })).toBeDisabled();
    // Before launch the site is closed to search engines.
    expect(await (await request.get('/robots.txt')).text()).toMatch(/Disallow: \/\s*$/m);

    await page.goto('/admin/setup');
    await expect(page.getByRole('heading', { name: 'בוא נגדיר את האתר שלך' })).toBeVisible();
    await page.getByRole('button', { name: 'פרטי העסק' }).click();
    await page.getByRole('textbox', { name: /שם העסק/ }).fill('עסק בדיקה');
    await page.getByRole('button', { name: 'שמירה ומעבר לשלב הבא' }).click();
    await page.getByRole('button', { name: 'מעבר לשלב הבא בלי שמירה' }).click();
    await page.getByRole('textbox', { name: /מייל ציבורי/ }).fill('owner@example.com');
    await page.getByRole('button', { name: 'שמירה ומעבר לשלב הבא' }).click();
    await page.getByRole('textbox', { name: /כותרת ברירת מחדל/ }).fill('עסק בדיקה בירושלים');
    await page.getByRole('textbox', { name: /תיאור ברירת מחדל/ }).fill('תיאור של העסק והשירותים שהוא מציע בירושלים.');
    await page.getByRole('button', { name: 'שמירה ומעבר לשלב הבא' }).click();
    await page.getByRole('button', { name: 'סיום ההגדרה הראשונית' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    // Ready now: launch, and the site opens to search engines.
    await expect(page.getByRole('button', { name: 'השקת האתר' })).toBeEnabled();
    await page.getByRole('button', { name: 'השקת האתר' }).click();
    await expect(page.getByText(/האתר הושק/)).toBeVisible({ timeout: 15000 });
    await expect(readiness.getByText('האתר פתוח למנועי חיפוש.')).toBeVisible();
    const sitemap = await (await request.get('/sitemap.xml')).text();
    expect(sitemap).toContain('/services/example-service');
    expect(sitemap).toContain('/blog/category/guides');
    expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap:');
  }

  // The groups are in the sidebar on a desktop and on the menu screen on a
  // phone, where the sidebar is not shown.
  const phone = !(await page.locator('aside').isVisible());
  if (phone) await page.goto('/admin/menu');
  const contentGroup = page.getByRole('button', { name: 'ניהול תוכן' }).first();
  await expect(contentGroup).toHaveAttribute('aria-expanded', 'false');
  await contentGroup.click();
  await expect(contentGroup).toHaveAttribute('aria-expanded', 'true');
  await contentGroup.click();
  await expect(contentGroup).toHaveAttribute('aria-expanded', 'false');
  if (phone) return;
  await page.goto('/admin/content/service');
  await expect(page.getByRole('button', { name: 'ניהול תוכן' }).first()).toHaveAttribute('aria-expanded', 'true');
});

test('an admin can sign in, write a page and publish it to the live site', async ({ page }) => {
  const title = `דף שנכתב בדפדפן ${Date.now()}`;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    // The console line for a failed request carries no URL; the response
    // listener below reports those, with the address, and lets the expected
    // favicon probe through.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
      errors.push(message.text());
    }
  });
  page.on('response', (response) => {
    // The base ships no brand icon on purpose — the owner uploads one in
    // Settings — so the browser's automatic /favicon.ico probe is expected.
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });

  await login(page);
  await expect(page.getByRole('heading', { name: 'לוח בקרה' })).toBeVisible();

  await page.goto('/admin/content/page/new');
  await page.getByRole('textbox', { name: 'כותרת', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'תוכן העמוד' }).fill('טקסט שנכתב בדפדפן, עם **הדגשה**.');
  await page.getByRole('button', { name: 'שמירת טיוטה' }).click();
  await expect(page.getByText(/נשמר כטיוטה/)).toBeVisible({ timeout: 15000 });

  await page.getByRole('button', { name: 'פרסום לאתר' }).click();
  await expect(page.getByText('פורסם. השינוי כבר באתר.')).toBeVisible({ timeout: 15000 });
  // Creating a new entry navigates to its own URL, so the editor remounts with
  // the refreshed server state a moment after the toast.
  await expect(page.getByText('מפורסם').first()).toBeVisible({ timeout: 10000 });

  // Published means on the site, not a badge in the admin: follow the link the
  // editor offers and read the page a visitor would get.
  const publicPath = new URL(await page.getByRole('link', { name: /הדף המפורסם באתר/ }).getAttribute('href') ?? '/', page.url()).pathname;
  await page.goto(publicPath);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('הדגשה')).toBeVisible();

  expect(errors).toEqual([]);
});

test('every admin screen loads without a client-side error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await login(page);
  for (const path of ['/admin/inbox', '/admin/media', '/admin/settings', '/admin/setup', '/admin/seo', '/admin/system', '/admin/export', '/admin/content/page', '/admin/content/category']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('a settings change is saved and reaches the live site', async ({ page }) => {
  await login(page);
  await page.goto('/admin/settings');
  // A value that differs from what is stored, so the change is a real one:
  // the save button stays disabled when nothing has changed, by design.
  const businessName = `עסק מהדפדפן ${Date.now()}`;
  await page.getByRole('textbox', { name: 'שם העסק' }).fill(businessName);
  await page.getByRole('button', { name: /שמירת פרטי העסק/ }).click();
  await expect(page.getByText(/נשמרה והאתר עודכן/)).toBeVisible({ timeout: 15000 });

  // Saved is not the claim being tested — visible on the live site is.
  await page.goto('/');
  await expect(page.getByText(businessName).first()).toBeVisible();
});

test('the accessibility toolbar follows its settings on the live site', async ({ page }) => {
  await login(page);
  const choose = async (label: string) => {
    await page.goto('/admin/settings?group=accessibility');
    await page.getByRole('radiogroup', { name: 'מיקום הכפתור' }).getByRole('radio', { name: label }).click();
    await page.getByRole('button', { name: 'שמירת נגישות' }).click();
    await expect(page.getByText(/נשמרה והאתר עודכן/)).toBeVisible({ timeout: 15000 });
  };
  const middle = () => page.viewportSize()!.width / 2;

  // "Right" is the screen's right in a Hebrew site: the inline-start corner.
  await choose('ימין');
  try {
    await page.goto('/');
    const box = (await page.locator('[data-a11y-trigger]').boundingBox())!;
    expect(box.x).toBeGreaterThan(middle());
  } finally {
    await choose('אוטומטי');
  }
  // Automatic: the corner without the WhatsApp button, the left in Hebrew.
  await page.goto('/');
  const box = (await page.locator('[data-a11y-trigger]').boundingBox())!;
  expect(box.x + box.width).toBeLessThan(middle());
});

test('a visitor can submit the contact form and the enquiry reaches the inbox', async ({ page }) => {
  await page.goto('/contact');
  await page.getByRole('textbox', { name: /^שם/ }).fill('מבקר מהדפדפן');
  await page.getByRole('textbox', { name: /^טלפון/ }).fill('050-9876543');
  await page.getByRole('textbox', { name: /איך נוכל לעזור/ }).fill('בדיקה מלאה מהדפדפן.');
  // The form refuses an instant submission; the signed render token says how old it is.
  await page.waitForTimeout(4000);
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: /שליחת הפנייה/ }).click();
  await expect(page.getByText(/הפנייה נשלחה/)).toBeVisible({ timeout: 15000 });

  await login(page);
  await page.goto('/admin/inbox');
  await expect(page.getByText('מבקר מהדפדפן')).toBeVisible();
});

test('the form refuses to submit without the consent box', async ({ page }) => {
  await page.goto('/contact');
  await page.getByRole('textbox', { name: /^שם/ }).fill('ללא אישור');
  await page.getByRole('textbox', { name: /^טלפון/ }).fill('050-1112222');
  await page.getByRole('button', { name: /שליחת הפנייה/ }).click();
  // Said twice on purpose: in the summary, which takes focus and links to the
  // box, and beside the box itself.
  const summary = page.locator('#contact-problems');
  await expect(summary).toBeFocused();
  await expect(summary.getByRole('link', { name: /צריך לאשר את השורה הזו/ })).toHaveAttribute('href', '#contact-consent');
  await expect(page.locator('#contact-consent-error')).toHaveText(/צריך לאשר את השורה הזו/);
  await expect(page.getByRole('checkbox', { name: /אני מאשר/ })).toHaveAttribute('aria-invalid', 'true');
});

test('a draft is invisible, publishing makes it live, and removing it takes it down', async ({ page, browser }) => {
  const stamp = Date.now();
  const title = `מחזור חיים ${stamp}`;
  const slug = `lifecycle-${stamp}`;
  await login(page);

  await page.goto('/admin/content/page/new');
  await page.getByRole('textbox', { name: 'כותרת', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'תוכן העמוד' }).fill('טקסט של טיוטה.');
  await page.getByRole('button', { name: 'כתובת ומצב' }).click();
  await page.getByLabel('כתובת הדף (Slug)').fill(slug);
  await page.getByRole('button', { name: 'שמירת טיוטה' }).click();
  await expect(page.getByText(/נשמר כטיוטה/)).toBeVisible({ timeout: 15000 });
  await page.waitForURL(/\/admin\/content\/page\/ent_/);

  // A visitor asking for the address of a draft gets nothing.
  const visitor = await browser.newContext();
  const visitorPage = await visitor.newPage();
  const draftResponse = await visitorPage.goto(`/${slug}`);
  expect(draftResponse?.status()).toBe(404);

  await page.getByRole('button', { name: 'פרסום לאתר' }).click();
  await expect(page.getByText('פורסם. השינוי כבר באתר.')).toBeVisible({ timeout: 15000 });
  const liveResponse = await visitorPage.goto(`/${slug}`);
  expect(liveResponse?.status()).toBe(200);
  await expect(visitorPage.getByRole('heading', { name: title })).toBeVisible();

  await page.getByRole('button', { name: 'כתובת ומצב' }).click();
  await page.getByRole('button', { name: 'הסרה מהאתר' }).click();
  await expect(page.getByText(/הוסר מהאתר/)).toBeVisible({ timeout: 15000 });
  const removedResponse = await visitorPage.goto(`/${slug}`);
  expect(removedResponse?.status()).toBe(404);
  await visitor.close();
});

test('reordering services in the admin changes their order on the live site', async ({ page }) => {
  // One move per step, each confirmed by its own "saved" message: the time
  // grows with the services the example site and earlier journeys published.
  test.setTimeout(120_000);
  const stamp = Date.now();
  const first = `שירות א ${stamp}`;
  const second = `שירות ב ${stamp}`;
  await login(page);

  for (const title of [first, second]) {
    await page.goto('/admin/content/service/new');
    await page.getByRole('textbox', { name: 'כותרת', exact: true }).fill(title);
    await page.getByRole('textbox', { name: 'תקציר' }).fill('שורה קצרה על השירות.');
    await page.getByRole('button', { name: 'פרסום לאתר' }).click();
    await expect(page.getByText('פורסם. השינוי כבר באתר.')).toBeVisible({ timeout: 15000 });
  }

  await page.goto('/admin/content/service');
  const rowOf = (title: string) => page.getByRole('listitem').filter({ hasText: title });
  // The newer service starts below the older one; move it to the top.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const up = rowOf(second).getByRole('button', { name: 'הזזה למעלה' });
    if (await up.isDisabled()) break;
    await up.click();
    await expect(page.getByText(/הסדר נשמר/)).toBeVisible({ timeout: 15000 });
    await page.getByText(/הסדר נשמר/).waitFor({ state: 'hidden', timeout: 15000 }).catch(() => undefined);
  }

  await page.goto('/services');
  // The service titles, by their place in the list rather than their level:
  // on this page they are the <h1>'s direct subsections, so <h2>.
  const headings = await page.locator('main li').getByRole('heading').allTextContents();
  expect(headings.indexOf(second)).toBeGreaterThanOrEqual(0);
  expect(headings.indexOf(second)).toBeLessThan(headings.indexOf(first));
});
