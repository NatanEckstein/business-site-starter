import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * THE TEMPLATE'S ACCEPTANCE JOURNEYS, in a real browser, on a desktop and on a
 * phone (both Playwright projects run every test here).
 *
 *   1. The owner edits a draft without touching the live site, publishes it,
 *      and brings back an earlier version through the admin.
 *   2. A visitor sends an enquiry while the mail service is failing; it is in
 *      the inbox, the inbox says the e-mail is still pending, and nobody
 *      without a session can see it.
 *   3. The contact form can be filled in and sent with the keyboard alone.
 *
 * The admin needs password sign-in (development and preview only), so these
 * run when `E2E_ADMIN_EMAIL`/`E2E_ADMIN_PASSWORD` are set. The mail service is
 * expected to fail here: CI points `EMAIL_API_URL` at a port nothing listens
 * on outside `forms.spec.ts`'s own test.
 */

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? '';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? '';
/** The forms refuse a submission sent faster than a person could fill them in. */
const FILL_TIME_MS = 3_500;

test.describe.configure({ mode: 'serial' });

const stamp = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function login(page: Page) {
  await page.goto('/admin/login');
  await page.getByLabel('מייל').fill(ADMIN_EMAIL);
  await page.getByLabel('סיסמה').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForURL((url) => url.pathname.startsWith('/admin') && !url.pathname.startsWith('/admin/login'));
}

/** A visitor with no cookies at all, in a browser of its own. */
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

async function liveText(page: Page, path: string): Promise<string> {
  await page.goto(path);
  return page.locator('main').innerText();
}

test.describe('the owner and the live site', () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, 'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run the admin journeys');

  test('a draft stays off the live site until published, and an earlier version can be brought back', async ({ page, browser }) => {
    const id = stamp();
    const title = `שירות לבדיקה ${id}`;
    const original = `תקציר מקורי ${id}`;
    const changed = `תקציר מעודכן ${id}`;
    const path = `/services/journey-${id}`;

    await login(page);
    await page.goto('/admin/content/service/new');
    await page.getByRole('textbox', { name: 'כותרת', exact: true }).fill(title);
    await page.getByRole('textbox', { name: 'תקציר', exact: true }).fill(original);
    await page.getByRole('button', { name: 'כתובת ומצב' }).click();
    await page.locator('#entry-slug').fill(`journey-${id}`);
    await page.getByRole('button', { name: 'פרסום לאתר' }).click();
    await expect(page.getByText('פורסם. השינוי כבר באתר.')).toBeVisible({ timeout: 15_000 });
    await page.waitForURL(/\/admin\/content\/service\/ent_/);

    const guest = await visitor(browser);
    expect(await liveText(guest, path)).toContain(original);

    // A saved draft is not on the live site.
    await page.getByRole('button', { name: 'תוכן', exact: true }).click();
    await page.getByRole('textbox', { name: 'תקציר', exact: true }).fill(changed);
    await page.getByRole('button', { name: 'שמירת טיוטה' }).click();
    await expect(page.getByText('נשמר כטיוטה. עדיין לא באתר.')).toBeVisible({ timeout: 15_000 });
    let live = await liveText(guest, path);
    expect(live).toContain(original);
    expect(live).not.toContain(changed);

    // Publishing puts it there.
    await page.getByRole('button', { name: 'פרסום השינויים' }).click();
    await expect(page.getByText('פורסם. השינוי כבר באתר.')).toBeVisible({ timeout: 15_000 });
    expect(await liveText(guest, path)).toContain(changed);

    // The version history brings the earlier text back as a draft…
    await page.reload();
    const history = page.locator('aside').filter({ hasText: 'היסטוריית שינויים' });
    // The panel asks before restoring; the owner confirms.
    page.once('dialog', (dialog) => {
      expect(dialog.message()).toContain('לשחזר את גרסה');
      void dialog.accept();
    });
    await history.getByRole('button', { name: 'שחזור', exact: true }).first().click();
    await expect(page.getByText(/הגרסה שוחזרה כטיוטה/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('textbox', { name: 'תקציר', exact: true })).toHaveValue(original, { timeout: 10_000 });
    expect(await liveText(guest, path)).toContain(changed);

    // …and publishing it puts it back on the live site.
    await page.getByRole('button', { name: 'פרסום השינויים' }).click();
    await expect(page.getByText('פורסם. השינוי כבר באתר.')).toBeVisible({ timeout: 15_000 });
    live = await liveText(guest, path);
    expect(live).toContain(original);
    expect(live).not.toContain(changed);
    await guest.context().close();
  });
});

test.describe('an enquiry from the site', () => {
  test('is stored while the mail service fails, shown in the inbox, and closed to anyone without a session', async ({ page, browser }) => {
    test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, 'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to read the inbox');
    const name = `פונה ${stamp()}`;

    await page.goto('/contact');
    await page.getByRole('textbox', { name: /^שם/ }).fill(name);
    await page.getByRole('textbox', { name: /^טלפון/ }).fill('050-1234567');
    await page.getByRole('textbox', { name: /איך נוכל לעזור/ }).fill('פנייה מבדיקת דפדפן.');
    await page.getByRole('checkbox', { name: /אני מאשר\/ת שתחזרו אליי/ }).check();
    await page.waitForTimeout(FILL_TIME_MS);
    await page.getByRole('button', { name: 'שליחת הפנייה' }).click();
    await expect(page.getByText('הפנייה נשלחה')).toBeVisible({ timeout: 15_000 });

    // Nobody without a session reaches it: not the screen, not the API.
    const guest = await visitor(browser);
    await guest.goto('/admin/inbox');
    await expect(guest).toHaveURL(/\/admin\/login/);
    const api = await guest.request.get('/api/admin/v1/submissions');
    expect(api.status()).toBe(401);
    expect(await api.text()).not.toContain(name);
    await guest.context().close();

    // The owner finds it, and the inbox says where the e-mail stands.
    const ownerContext = await browser.newContext();
    const owner = await ownerContext.newPage();
    await login(owner);
    await owner.goto(`/admin/inbox?search=${encodeURIComponent(name)}`);
    await owner.getByRole('link', { name: new RegExp(name) }).first().click();
    await expect(owner.getByRole('heading', { name, level: 1 })).toBeVisible();
    await expect(owner.getByText('050-1234567').first()).toBeVisible();
    // The e-mail card: not sent (the mail service is failing), and the enquiry is safe regardless.
    await expect(owner.getByRole('heading', { name: 'התראה במייל' })).toBeVisible();
    await expect(owner.getByText(/ממתינה לשליחה|השליחה נכשלה|לא מוגדר/).first()).toBeVisible();
    await expect(owner.getByText(/הפנייה (עצמה )?נשמרה/).first()).toBeVisible();
    await expect(owner.getByText('נשלחה', { exact: true })).toHaveCount(0);
    await ownerContext.close();
  });

  test('can be written and sent with the keyboard alone', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a phone has no hardware keyboard to drive the form with');
    const name = `מקלדת ${stamp()}`;
    await page.goto('/contact');
    await page.getByRole('textbox', { name: /^שם/ }).focus();
    await page.keyboard.type(name);
    await page.keyboard.press('Tab');
    await page.keyboard.type('050-7654321');
    // Through the remaining fields to the consent box, by Tab only.
    for (let i = 0; i < 12; i += 1) {
      const focused = await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.type ?? '');
      if (focused === 'checkbox') break;
      await page.keyboard.press('Tab');
    }
    await page.keyboard.press('Space');
    await expect(page.getByRole('checkbox', { name: /אני מאשר\/ת שתחזרו אליי/ })).toBeChecked();
    await page.waitForTimeout(FILL_TIME_MS);
    for (let i = 0; i < 6; i += 1) {
      const focusedName = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
      if (focusedName.includes('שליחת הפנייה')) break;
      await page.keyboard.press('Tab');
    }
    await page.keyboard.press('Enter');
    // The thank-you takes focus, so a screen reader announces it.
    await expect(page.getByText('הפנייה נשלחה')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(':focus')).toContainText('הפנייה נשלחה');
  });
});

test.describe('the example site on a phone and a desktop', () => {
  test('listings, an article in its category, and the menu work at this width', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // No horizontal scrolling at this width.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    if (isMobile) {
      await page.getByRole('button', { name: 'פתיחת התפריט' }).click();
      await expect(page.getByRole('dialog').getByRole('link', { name: 'בלוג' })).toBeVisible();
      await page.getByRole('dialog').getByRole('link', { name: 'בלוג' }).click();
    } else {
      await page.getByRole('navigation', { name: 'ניווט ראשי' }).getByRole('link', { name: 'בלוג' }).click();
    }
    await expect(page).toHaveURL(/\/blog$/);
    await page.getByRole('link', { name: 'איך כותבים כתבה ראשונה' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'איך כותבים כתבה ראשונה' })).toBeVisible();
    await page.getByRole('link', { name: 'מדריכים' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'מדריכים' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'כתבה שנייה לדוגמה' })).toBeVisible();
  });
});
