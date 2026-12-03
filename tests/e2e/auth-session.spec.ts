import { expect, test, type Page } from '@playwright/test';

/**
 * SIGNING IN AND OUT, AND WHAT THE BROWSER CAN STILL REACH AFTERWARDS.
 *
 * Driven through a real browser because the failures this covers happen only
 * there: Chrome and Safari apply the CSP's `form-action 'self'` to the redirect
 * after a form post, the back/forward cache and Next's router replay screens
 * without asking the server, and a client-side navigation renders a page
 * without its layout.
 *
 * Needs a password login (development and preview only), so it runs when
 * `E2E_ADMIN_EMAIL` and `E2E_ADMIN_PASSWORD` are set. Run it once more with
 * the server's `SITE_URL` naming a different host from `E2E_BASE_URL` — say
 * `SITE_URL=http://localhost:3000` against `http://127.0.0.1:3000` — which is
 * how every Vercel preview is reached; that is where sign-in and sign-out used
 * to do nothing at all.
 */

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? '';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? '';

test.describe.configure({ mode: 'serial' });
test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, 'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run the sign-in journeys');

const ADMIN_SCREEN = /\/admin(?:\/(?!login)[^?]*)?(?:\?|$)/;

async function signIn(page: Page, password = ADMIN_PASSWORD) {
  await page.goto('/admin/login');
  await page.getByLabel('מייל').fill(ADMIN_EMAIL);
  await page.getByLabel('סיסמה').fill(password);
  await page.getByRole('button', { name: 'כניסה' }).click();
}

/** The sign-out button: in the sidebar on a desktop, on the menu screen on a phone. */
async function signOut(page: Page) {
  const sidebar = page.locator('aside').getByRole('button', { name: 'יציאה' });
  if (!(await sidebar.isVisible())) await page.goto('/admin/menu');
  await page.getByRole('button', { name: 'יציאה' }).first().click();
  await page.waitForURL(/\/admin\/login\?signed_out=1/);
}

/**
 * Move to another admin screen the way a person does — a client-side
 * navigation. The inbox is in the sidebar on a desktop and in the menu on a
 * phone; the menu is a link in the phone's top bar.
 */
async function clickToAnotherScreen(page: Page): Promise<string> {
  const here = new URL(page.url()).pathname;
  for (const href of ['/admin/inbox', '/admin/menu', '/admin']) {
    if (href === here) continue;
    const link = page.locator(`a[href="${href}"]:visible`).first();
    if (await link.count()) {
      await link.click();
      return href;
    }
  }
  throw new Error(`no admin link to follow from ${here}`);
}

const sessionCookies = async (page: Page) =>
  (await page.context().cookies()).filter((cookie) => cookie.name.endsWith('admin_session'));

test('a wrong password is answered on the login screen, with the reason', async ({ page }) => {
  await signIn(page, `${ADMIN_PASSWORD}-wrong`);
  await expect(page).toHaveURL(/\/admin\/login\?error=bad_credentials/);
  await expect(page.getByRole('alert').filter({ hasText: 'הפרטים שהוזנו אינם נכונים' })).toBeVisible();
  expect(await sessionCookies(page)).toHaveLength(0);
});

test('signing in lands in the admin, on the address the browser used', async ({ page, baseURL }) => {
  const violations: string[] = [];
  page.on('console', (message) => { if (/Content Security Policy/.test(message.text())) violations.push(message.text()); });
  await signIn(page);
  await page.waitForURL(ADMIN_SCREEN);
  expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
  expect(violations).toEqual([]);
  expect(await sessionCookies(page)).toHaveLength(1);
});

test('signing out ends the session: Back, Forward, reload, the address bar and the API all find it gone', async ({ page }) => {
  await signIn(page);
  await page.waitForURL(ADMIN_SCREEN);
  const visited = await clickToAnotherScreen(page);
  await page.waitForURL((url) => url.pathname === visited);

  await signOut(page);
  await expect(page.getByRole('status').filter({ hasText: 'יצאת מהמערכת' })).toBeVisible();
  expect(await sessionCookies(page)).toHaveLength(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/login/);
  await expect(page.getByRole('heading', { name: 'כניסה לניהול' })).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(/\/admin\/login/);

  await page.reload();
  await expect(page).toHaveURL(/\/admin\/login/);

  await page.goto(visited);
  await expect(page).toHaveURL(/\/admin\/login(?:\?redirectTo=|$)/);

  expect(await page.evaluate(async () => (await fetch('/api/admin/v1/system')).status)).toBe(401);
});

test('a session that ends mid-work: the next click is the login screen, and Back does not bring the admin back', async ({ page }) => {
  await signIn(page);
  await page.waitForURL(ADMIN_SCREEN);
  const first = await clickToAnotherScreen(page);
  await page.waitForURL((url) => url.pathname === first);

  // As when the idle timeout passes or the session is revoked elsewhere.
  await page.context().clearCookies();
  await clickToAnotherScreen(page);
  await expect(page).toHaveURL(/\/admin\/login/);
  await expect(page.getByRole('heading', { name: 'כניסה לניהול' })).toBeVisible();
  // The login screen was reached inside the admin's document, whose router
  // still holds the screens visited; it loads itself afresh to let them go.
  await page.waitForFunction(() => {
    const entry = performance.getEntriesByType('navigation')[0];
    return Boolean(entry) && new URL(entry!.name).pathname === window.location.pathname;
  });

  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/login/);
  await expect(page.getByRole('heading', { name: 'כניסה לניהול' })).toBeVisible();
});

test('signing in from a link to an admin screen comes back to that screen', async ({ page }) => {
  await page.goto('/admin/inbox?status=new');
  await expect(page).toHaveURL(/\/admin\/login\?redirectTo=%2Fadmin%2Finbox%3Fstatus%3Dnew/);
  await page.getByLabel('מייל').fill(ADMIN_EMAIL);
  await page.getByLabel('סיסמה').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForURL(/\/admin\/inbox\?status=new/);
});

/**
 * What any visitor can send: the headers of a client-side navigation, asking
 * for one admin screen without its layout — with no cookie, and with a cookie
 * that is not a session.
 */
test('no admin screen is rendered for a request without a session, layout or not', async ({ request }) => {
  const tree = encodeURIComponent(JSON.stringify(
    ['', { children: ['admin', { children: ['(panel)', { children: ['__PAGE__', {}] }] }] }, null, null, true],
  ));
  for (const cookie of [undefined, 'admin_session=forged; __Host-admin_session=forged']) {
    for (const screen of ['/admin/inbox', '/admin/settings', '/admin/system', '/admin/export']) {
      const response = await request.get(`${screen}?_rsc=probe`, {
        headers: { rsc: '1', 'next-router-state-tree': tree, ...(cookie ? { cookie } : {}) },
        maxRedirects: 5,
      });
      const body = await response.text();
      const label = `${screen} ${cookie ? 'forged cookie' : 'no cookie'}`;
      // Sent to the login screen — by the proxy when there is no cookie, by
      // the screen itself when the cookie is not a session.
      expect(new URL(response.url()).pathname === '/admin/login' || body.includes('/admin/login'), label).toBe(true);
      for (const marker of ['כתובות מנהלים', 'SESSION_SECRET', 'יומן פעולות', 'Webhook']) {
        expect(body, `${label}: ${marker}`).not.toContain(marker);
      }
    }
  }
});

// ── An open screen whose session changes under it ───────────────────────────

/**
 * A CSRF token is bound to the session that issued it and expires after three
 * hours. A screen used to keep the one it was loaded with forever: three hours
 * into one tab, or after signing in again elsewhere, every save failed with
 * "refresh the page". The screen now fetches the current token and retries.
 */
test('a save made with a token from before is renewed and goes through', async ({ page }) => {
  await signIn(page);
  await page.waitForURL(ADMIN_SCREEN);
  // A draft, so nothing the other journeys look at — the setup progress, the
  // live site — is changed by this one.
  await page.goto('/admin/content/page/new');
  let stale = true;
  await page.route('**/api/admin/v1/content/**', async (route) => {
    if (route.request().method() === 'GET' || !stale) return route.continue();
    stale = false;
    await route.continue({ headers: { ...route.request().headers(), 'x-csrf-token': 'issued-before-this-session' } }); // secret-scan: allow — a fake, stale token
  });
  const renewed = page.waitForRequest((request) => request.url().endsWith('/api/auth/session'));
  await page.getByRole('textbox', { name: 'כותרת', exact: true }).fill(`טיוטה עם אסימון ישן ${Date.now()}`);
  await page.getByRole('textbox', { name: 'תוכן העמוד' }).fill('נשמר אחרי חידוש האסימון.');
  await page.getByRole('button', { name: 'שמירת טיוטה' }).click();
  await renewed;
  await expect(page.getByText(/נשמר כטיוטה/)).toBeVisible({ timeout: 15000 });
  expect(stale).toBe(false);
});

test('a session that ends while there is unsaved work keeps the work on screen and says so', async ({ page }) => {
  await signIn(page);
  await page.waitForURL(ADMIN_SCREEN);
  await page.goto('/admin/content/page/new');
  const title = `טיוטה שלא נשמרה ${Date.now()}`;
  await page.getByRole('textbox', { name: 'כותרת', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'תוכן העמוד' }).fill('עבודה שאסור לאבד.');
  await page.context().clearCookies();
  await page.getByRole('button', { name: 'שמירת טיוטה' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'ההתחברות הסתיימה' })).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/content\/page\/new/);
  await expect(page.getByRole('textbox', { name: 'כותרת', exact: true })).toHaveValue(title);
});

test('signing out in one tab sends another to the login screen the next time it is looked at', async ({ context }) => {
  const first = await context.newPage();
  await signIn(first);
  await first.waitForURL(ADMIN_SCREEN);
  const second = await context.newPage();
  await second.goto('/admin/inbox');
  await expect(second.getByRole('heading', { name: 'פניות', level: 1 })).toBeVisible();

  await signOut(first);
  // The person switches back to the other tab.
  await second.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(second).toHaveURL(/\/admin\/login\?redirectTo=%2Fadmin%2Finbox/);
});

/**
 * A hosting platform answers some requests itself, in plain text: Vercel caps
 * a request body at 4.5 MB, and a proxy in front of another host may cap it
 * lower. The upload used to read that answer as JSON, fail inside the handler
 * and say nothing.
 */
test('an upload answered with something other than JSON says what happened', async ({ page }) => {
  await signIn(page);
  await page.waitForURL(ADMIN_SCREEN);
  await page.goto('/admin/media');
  await page.route('**/api/admin/v1/media', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 413, contentType: 'text/plain', body: 'Request Entity Too Large' })
    : route.continue());
  await page.getByLabel('תיאור חלופי לתמונה (Alt text)').fill('בדיקה');
  await page.locator('#media-upload').setInputFiles({
    name: 'large.png', mimeType: 'image/png',
    buffer: Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex'),
  });
  await expect(page.getByText('הקובץ או התוכן גדולים מדי לשליחה לשרת')).toBeVisible();
});

/**
 * The upload screen used to promise 8 MB, which Vercel's 4.5 MB cap on a
 * request never let through: a 6 MB photo was refused by the platform after
 * the wait. The screen now says the limit production keeps, and a larger file
 * is refused before a byte is sent.
 */
test('the upload screen says the limit production keeps, and a larger file is refused before it is sent', async ({ page }) => {
  await signIn(page);
  await page.waitForURL(ADMIN_SCREEN);
  await page.goto('/admin/media');
  await expect(page.getByText('תמונה או PDF, עד 4MB.')).toBeVisible();
  let sent = 0;
  await page.route('**/api/admin/v1/media', (route) => {
    if (route.request().method() === 'POST') sent += 1;
    return route.continue();
  });
  await page.getByLabel('תיאור חלופי לתמונה (Alt text)').fill('בדיקה');
  const png = Buffer.alloc(4 * 1024 * 1024 + 1);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(png);
  await page.locator('#media-upload').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByText('הקובץ גדול מ-4MB, ולכן אי אפשר להעלות אותו.')).toBeVisible();
  expect(sent).toBe(0);
});

/**
 * Next's draft-mode cookie is one value per build and outlives the session.
 * It used to be all a browser needed to see unpublished drafts — after signing
 * out, or copied into a browser that never signed in.
 */
test('drafts stop showing when the person signs out, and a copied draft cookie shows nothing', async ({ page, browser }) => {
  const title = `טיוטה פרטית ${Date.now()}`;
  await signIn(page);
  await page.waitForURL(ADMIN_SCREEN);
  await page.goto('/admin/content/page/new');
  await page.getByRole('textbox', { name: 'כותרת', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'תוכן העמוד' }).fill('טקסט שעדיין לא פורסם.');
  await page.getByRole('button', { name: 'שמירת טיוטה' }).click();
  await expect(page.getByText(/נשמר כטיוטה/)).toBeVisible({ timeout: 15000 });
  // A new entry moves to its own address once it is saved.
  await page.waitForURL((url) => /^\/admin\/content\/page\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith('/new'));
  const id = new URL(page.url()).pathname.split('/').at(-1)!;

  await page.goto(`/api/preview?id=${id}`);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  const draftPath = new URL(page.url()).pathname;
  const draftCookie = (await page.context().cookies()).filter((cookie) => cookie.name === '__prerender_bypass');

  const stranger = await browser.newContext();
  await stranger.addCookies(draftCookie);
  const strangerPage = await stranger.newPage();
  const strangerView = await strangerPage.goto(draftPath);
  expect(strangerView?.status()).toBe(404);
  await expect(strangerPage.getByText(title)).toHaveCount(0);
  await stranger.close();

  await signOut(page);
  const after = await page.goto(draftPath);
  expect(after?.status()).toBe(404);
  await expect(page.getByText(title)).toHaveCount(0);
});
