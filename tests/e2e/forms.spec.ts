import { expect, test, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { audit, report } from './helpers/axe';

/**
 * AN ENQUIRY, FROM THE VISITOR'S BROWSER TO THE OWNER'S INBOX AND E-MAIL.
 *
 * Driven through a real browser because what matters here happens only there:
 * a browser with JavaScript off posting the form itself and being sent back to
 * a page that shows the outcome — with nothing the visitor typed in any
 * address it requested; the browser's own checks before anything is sent;
 * every field kind as a real control, keyboard and screen reader included;
 * and what the owner then reads.
 *
 * The custom form is the reference form (`@core/forms/reference`), which asks
 * for every kind a public form supports. It exists only on a server started
 * with `QA_FIXTURES=on` outside production; without it those tests skip.
 * The inbox needs `E2E_ADMIN_EMAIL`/`E2E_ADMIN_PASSWORD`, and the e-mail test
 * needs the server's `EMAIL_API_URL` pointed at `http://127.0.0.1:$E2E_MAIL_PORT/emails`
 * and `CRON_SECRET` given to the test as `E2E_CRON_SECRET`.
 */

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? '';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? '';
const MAIL_PORT = Number(process.env.E2E_MAIL_PORT ?? 0);
const CRON_SECRET = process.env.E2E_CRON_SECRET ?? '';
const REFERENCE = '/qa/forms/qa-reference';
/** The forms refuse a submission sent faster than a person could fill them in. */
const FILL_TIME_MS = 3_500;

const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

async function referenceAvailable(page: Page): Promise<boolean> {
  const response = await page.request.get(REFERENCE);
  // Where the fixtures are switched on (CI), a missing reference form is a
  // failure, not a reason to skip: five journeys would otherwise pass unseen.
  if (process.env.QA_FIXTURES === 'on') expect(response.status(), `${REFERENCE} with QA_FIXTURES=on`).toBe(200);
  return response.status() === 200;
}

/** Every address the browser asked for, to prove none of them holds an answer. */
function recordRequests(page: Page): Array<{ method: string; url: string }> {
  const seen: Array<{ method: string; url: string }> = [];
  page.on('request', (request) => seen.push({ method: request.method(), url: request.url() }));
  return seen;
}

function expectNoneHolds(addresses: string[], secrets: string[]) {
  for (const address of addresses) {
    const plain = (() => { try { return decodeURIComponent(address); } catch { return address; } })();
    for (const secret of secrets) expect(plain, `"${secret}" in ${address}`).not.toContain(secret);
  }
}

async function login(page: Page) {
  await page.goto('/admin/login');
  await page.getByLabel('מייל').fill(ADMIN_EMAIL);
  await page.getByLabel('סיסמה').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForURL((url) => url.pathname.startsWith('/admin') && !url.pathname.startsWith('/admin/login'));
}

/** The script has taken the form over: from here the browser does not validate or send it. */
async function scripted(page: Page, key: string) {
  await expect(page.locator(`form[data-site-form="${key}"]`)).toHaveAttribute('novalidate', '');
}

const field = (page: Page, key: string, name: string) => page.locator(`#${key}-${name}`);

/** Fill the reference form with a complete, valid answer. */
async function fillReference(page: Page, name: string) {
  const f = (n: string) => field(page, 'qa-reference', n);
  await f('fullName').fill(name);
  await f('phone').fill('052-7654321');
  await f('email').fill(`ref-${stamp()}@example.com`);
  await f('companySite').fill('www.example.co.il');
  await f('rooms').fill('3');
  await f('budget').fill('12,500');
  await f('startDate').fill('2026-12-01');
  await f('visitAt').fill('2026-12-02T08:15');
  await f('area').selectOption({ label: 'צפון' });
  await page.getByRole('radio', { name: 'ערב' }).check();
  await page.getByRole('checkbox', { name: 'תכנון ועיצוב' }).check();
  await page.getByRole('checkbox', { name: 'ביצוע' }).check();
  await page.getByRole('checkbox', { name: 'אני כבר לקוח/ה' }).check();
  await page.getByRole('checkbox', { name: 'לשלוח לי סיכום במייל' }).uncheck();
  await page.getByRole('checkbox', { name: /קראתי ואני מסכים/ }).check();
  await f('details').fill('שורה ראשונה\nשורה שנייה');
  await page.getByRole('checkbox', { name: /אני מאשר\/ת שתחזרו/ }).check();
}

// ── Without JavaScript ──────────────────────────────────────────────────────

/**
 * Without a script the page still scrolls smoothly to a focused field, and
 * Playwright's "is it still moving?" check never settles on an element under
 * a smooth scroll in a page with JavaScript off. The reduced-motion
 * preference turns smooth scrolling off (`globals.css`); nothing else about
 * the form depends on it.
 */
const NO_SCRIPT = { javaScriptEnabled: false, reducedMotion: 'reduce' } as const;

test.describe('without JavaScript', () => {
  test.use(NO_SCRIPT);

  test('the contact form is sent, the page says so, and no address holds what was typed', async ({ page }) => {
    const requests = recordRequests(page);
    const id = stamp();
    const name = `ללא סקריפט ${id}`;
    const email = `nojs-${id}@example.com`;
    await page.goto('/contact');
    await page.getByRole('textbox', { name: /^שם/ }).fill(name);
    await page.getByRole('textbox', { name: /^טלפון/ }).fill('050-1112233');
    await page.getByRole('textbox', { name: /^מייל/ }).fill(email);
    await page.getByRole('combobox', { name: 'הנושא' }).selectOption({ label: 'בקשת הצעת מחיר' });
    await page.getByRole('textbox', { name: /איך נוכל לעזור/ }).fill('נשלח בלי JavaScript.');
    await page.getByRole('checkbox', { name: /אני מאשר\/ת שתחזרו/ }).check();
    await page.waitForTimeout(FILL_TIME_MS);
    await page.getByRole('button', { name: 'שליחת הפנייה' }).click();

    await page.waitForURL(/\/contact#contact-sent$/);
    const panel = page.locator('#contact-sent');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('הפנייה נשלחה');
    await expect(page.locator('form[data-site-form="contact"]')).toHaveCount(0);

    const posts = requests.filter((r) => r.method === 'POST');
    expect(posts.map((r) => new URL(r.url).pathname)).toEqual(['/api/forms/contact']);
    expectNoneHolds([...requests.map((r) => r.url), page.url()], [name, email, '050-1112233', '0501112233', 'JavaScript']);
  });

  test('the browser checks the form before anything is sent', async ({ page }) => {
    const requests = recordRequests(page);
    await page.goto('/contact');
    await page.getByRole('textbox', { name: /^מייל/ }).fill('not-an-address');
    await page.getByRole('button', { name: 'שליחת הפנייה' }).click();
    await page.waitForTimeout(500);
    expect(new URL(page.url()).pathname).toBe('/contact');
    expect(requests.filter((r) => r.method === 'POST')).toEqual([]);
    expect(await page.locator('form[data-site-form="contact"]').evaluate((form: HTMLFormElement) => form.checkValidity())).toBe(false);
    for (const invalid of ['שם', 'טלפון', 'מייל']) {
      expect(await page.getByRole('textbox', { name: new RegExp(`^${invalid}`) }).evaluate((input: HTMLInputElement) => input.validity.valid), invalid).toBe(false);
    }
  });

  test('a form the server refuses comes back with each error, linked, and what was typed', async ({ page, browser }, testInfo) => {
    test.skip(!(await referenceAvailable(page)), 'the reference form needs QA_FIXTURES=on');
    const requests = recordRequests(page);
    const name = `חוזר בלי סקריפט ${stamp()}`;
    await page.goto(REFERENCE);
    await fillReference(page, name);
    // What a browser cannot check by itself: a number out of range, and a
    // group of boxes of which at least one must be ticked.
    await field(page, 'qa-reference', 'rooms').fill('40');
    await page.getByRole('checkbox', { name: 'תכנון ועיצוב' }).uncheck();
    await page.getByRole('checkbox', { name: 'ביצוע' }).uncheck();
    await page.waitForTimeout(FILL_TIME_MS);
    await page.getByRole('button', { name: 'שליחת טופס הייחוס' }).click();

    await page.waitForURL(/\/qa\/forms\/qa-reference#qa-reference-problems$/);
    const summary = page.locator('#qa-reference-problems');
    await expect(summary).toBeVisible();
    await expect(summary).toHaveAttribute('role', 'alert');
    await expect(summary).toContainText('חלק מהשדות אינם תקינים.');
    await expect(summary.getByRole('link', { name: 'מספר חדרים – לא יותר מ-12' })).toHaveAttribute('href', '#qa-reference-rooms');
    await expect(summary.getByRole('link', { name: /יש לבחור לפחות אפשרות אחת/ })).toHaveAttribute('href', '#qa-reference-services-0');

    // The answers are still there, each in its own kind of control.
    await expect(field(page, 'qa-reference', 'fullName')).toHaveValue(name);
    await expect(field(page, 'qa-reference', 'rooms')).toHaveValue('40');
    await expect(field(page, 'qa-reference', 'rooms')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#qa-reference-rooms-error')).toHaveText('מספר חדרים – לא יותר מ-12');
    await expect(field(page, 'qa-reference', 'budget')).toHaveValue('12,500');
    await expect(field(page, 'qa-reference', 'startDate')).toHaveValue('2026-12-01');
    await expect(field(page, 'qa-reference', 'area')).toHaveValue('north');
    await expect(page.getByRole('radio', { name: 'ערב' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'אני כבר לקוח/ה' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'לשלוח לי סיכום במייל' })).not.toBeChecked();
    await expect(field(page, 'qa-reference', 'details')).toHaveValue('שורה ראשונה\nשורה שנייה');
    expectNoneHolds([...requests.map((r) => r.url), page.url()], [name, '052-7654321', 'שורה ראשונה', 'example.co.il']);

    // axe is a script, so the page as it came back is audited in a browser
    // that has the same sealed result: the server renders the same state, and
    // the script, once it runs, must keep it rather than reset the form.
    const viewer = await browser.newContext({ javaScriptEnabled: true, viewport: page.viewportSize() ?? undefined });
    await viewer.addCookies(await page.context().cookies());
    const scriptedView = await viewer.newPage();
    await scriptedView.goto(REFERENCE);
    await scripted(scriptedView, 'qa-reference');
    await expect(scriptedView.locator('#qa-reference-problems')).toContainText('מספר חדרים – לא יותר מ-12');
    await expect(field(scriptedView, 'qa-reference', 'fullName')).toHaveValue(name);
    const { violations } = await audit(scriptedView, testInfo, `${REFERENCE} returned with errors (${testInfo.project.name})`);
    expect(violations, report(`${REFERENCE} returned with errors`, violations)).toEqual([]);
    await viewer.close();

    // Fixed and sent again: consent is given again, by the visitor, every time.
    await field(page, 'qa-reference', 'rooms').fill('3');
    await page.getByRole('checkbox', { name: 'ביצוע' }).check();
    await expect(page.getByRole('checkbox', { name: /אני מאשר\/ת שתחזרו/ })).not.toBeChecked();
    await page.getByRole('checkbox', { name: /אני מאשר\/ת שתחזרו/ }).check();
    await page.waitForTimeout(FILL_TIME_MS);
    await page.getByRole('button', { name: 'שליחת טופס הייחוס' }).click();
    await page.waitForURL(/#qa-reference-sent$/);
    await expect(page.locator('#qa-reference-sent')).toContainText('טופס הייחוס נשלח');
  });
});

// ── With JavaScript ─────────────────────────────────────────────────────────

test.describe('with JavaScript', () => {
  test('a form of every field kind is sent and its thank-you takes focus', async ({ page }, testInfo) => {
    test.skip(!(await referenceAvailable(page)), 'the reference form needs QA_FIXTURES=on');
    await page.goto(REFERENCE);
    await scripted(page, 'qa-reference');
    const { violations } = await audit(page, testInfo, `${REFERENCE} (${testInfo.project.name})`);
    expect(violations, report(REFERENCE, violations)).toEqual([]);

    const name = `כל הסוגים ${stamp()}`;
    await fillReference(page, name);
    await page.waitForTimeout(FILL_TIME_MS);
    const posted = page.waitForRequest((request) => request.url().endsWith('/api/forms/qa-reference') && request.method() === 'POST');
    await page.getByRole('button', { name: 'שליחת טופס הייחוס' }).click();
    const request = await posted;
    expect(request.headers()['content-type']).toContain('application/json');
    const body = request.postDataJSON() as { values: Record<string, unknown> };
    expect(body.values).toMatchObject({
      rooms: 3, budget: 12500, services: ['design', 'build'], existingCustomer: true, newsletter: false, termsAccepted: true,
      contactTime: 'evening', area: 'north', startDate: '2026-12-01', visitAt: '2026-12-02T08:15',
    });
    const panel = page.locator('#qa-reference-sent');
    await expect(panel).toBeVisible();
    await expect(panel).toBeFocused();
    expect(new URL(page.url()).pathname).toBe(REFERENCE);
  });

  test('errors are listed, linked to their fields, and nothing typed is lost', async ({ page }, testInfo) => {
    test.skip(!(await referenceAvailable(page)), 'the reference form needs QA_FIXTURES=on');
    await page.goto(REFERENCE);
    await scripted(page, 'qa-reference');
    await fillReference(page, `שגיאות ${stamp()}`);
    await field(page, 'qa-reference', 'rooms').fill('0');
    await field(page, 'qa-reference', 'startDate').fill('');
    await page.getByRole('checkbox', { name: 'תכנון ועיצוב' }).uncheck();
    await page.getByRole('checkbox', { name: 'ביצוע' }).uncheck();
    await page.getByRole('button', { name: 'שליחת טופס הייחוס' }).click();

    const summary = page.locator('#qa-reference-problems');
    await expect(summary).toBeVisible();
    await expect(summary).toBeFocused();
    await expect(summary.getByRole('link')).toHaveText([
      'מספר חדרים – לא פחות מ-1',
      'תאריך התחלה רצוי – שדה חובה',
      'השירותים שמעניינים אותך – יש לבחור לפחות אפשרות אחת',
    ]);
    await summary.getByRole('link', { name: 'מספר חדרים – לא פחות מ-1' }).click();
    await expect(field(page, 'qa-reference', 'rooms')).toBeFocused();
    await expect(field(page, 'qa-reference', 'rooms')).toHaveAttribute('aria-invalid', 'true');
    await expect(field(page, 'qa-reference', 'rooms')).toHaveAttribute('aria-describedby', /qa-reference-rooms-error/);
    await expect(page.getByRole('group', { name: /השירותים שמעניינים אותך/ })).toHaveAttribute('aria-describedby', /qa-reference-services-error/);
    await expect(field(page, 'qa-reference', 'budget')).toHaveValue('12,500');
    await expect(page.getByRole('radio', { name: 'ערב' })).toBeChecked();

    const { violations } = await audit(page, testInfo, `${REFERENCE} with errors (${testInfo.project.name})`);
    expect(violations, report(`${REFERENCE} with errors`, violations)).toEqual([]);

    // Fixing a field clears its error at once.
    await field(page, 'qa-reference', 'rooms').fill('2');
    await expect(field(page, 'qa-reference', 'rooms')).toHaveAttribute('aria-invalid', 'false');
  });

  test('the contact form still sends by script, with nothing in the address', async ({ page }) => {
    const requests = recordRequests(page);
    const name = `עם סקריפט ${stamp()}`;
    await page.goto('/contact');
    await scripted(page, 'contact');
    await page.getByRole('textbox', { name: /^שם/ }).fill(name);
    await page.getByRole('textbox', { name: /^טלפון/ }).fill('050-4445566');
    await page.getByRole('checkbox', { name: /אני מאשר\/ת שתחזרו/ }).check();
    await page.waitForTimeout(FILL_TIME_MS);
    await page.getByRole('button', { name: 'שליחת הפנייה' }).click();
    await expect(page.locator('#contact-sent')).toBeFocused();
    expectNoneHolds([...requests.map((r) => r.url), page.url()], [name, '050-4445566']);
  });
});

// ── What the owner sees ─────────────────────────────────────────────────────

test.describe('in the inbox', () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, 'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to open the inbox');

  test('an enquiry sent without JavaScript is stored and shown with its labels and readable values', async ({ browser, page }) => {
    test.skip(!(await referenceAvailable(page)), 'the reference form needs QA_FIXTURES=on');
    const name = `לתיבה ${stamp()}`;
    const visitor = await browser.newContext(NO_SCRIPT);
    const form = await visitor.newPage();
    await form.goto(REFERENCE);
    await fillReference(form, name);
    await form.waitForTimeout(FILL_TIME_MS);
    await form.getByRole('button', { name: 'שליחת טופס הייחוס' }).click();
    await form.waitForURL(/#qa-reference-sent$/);
    await visitor.close();

    await login(page);
    // The dashboard lists it, with its long address cut short in the row: no
    // enquiry may push the owner's screen sideways on a phone.
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.goto('/admin');
    expect(await sideways(), '/admin').toBeLessThanOrEqual(0);
    await page.goto(`/admin/inbox?search=${encodeURIComponent(name)}`);
    await page.getByRole('link', { name }).first().click();
    await page.waitForURL(/\/admin\/inbox\/sub_/);
    expect(await sideways(), 'the enquiry').toBeLessThanOrEqual(0);
    const details = page.locator('dl').first();
    const value = (label: string) => details.locator('div').filter({ has: page.locator('dt', { hasText: label }) }).locator('dd');
    await expect(value('שם מלא')).toHaveText(name);
    await expect(value('אתר העסק')).toHaveText('https://www.example.co.il');
    await expect(value('מספר חדרים')).toHaveText('3');
    await expect(value('תקציב משוער')).toHaveText('12,500 ₪');
    await expect(value('תאריך התחלה רצוי')).toHaveText('01.12.2026');
    await expect(value('מועד לביקור')).toHaveText('02.12.2026, 08:15');
    await expect(value('אזור')).toHaveText('צפון');
    await expect(value('מתי נוח לחזור אליך')).toHaveText('ערב');
    await expect(value('השירותים שמעניינים אותך').locator('li')).toHaveText(['תכנון ועיצוב', 'ביצוע']);
    await expect(value('אני כבר לקוח/ה')).toHaveText('כן');
    await expect(value('לשלוח לי סיכום במייל')).toHaveText('לא');
    await expect(details).not.toContainText('true');
    await expect(details).not.toContainText('design');
  });
});

test.describe('the notification e-mail', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(({ isMobile }) => isMobile, 'one delivery is enough; it runs in the desktop project');
  test.skip(!MAIL_PORT || !CRON_SECRET || !ADMIN_EMAIL || !ADMIN_PASSWORD,
    'set E2E_MAIL_PORT and E2E_CRON_SECRET (with the server\'s EMAIL_API_URL and CRON_SECRET) and the admin login');

  let server: Server | undefined;
  const received: Array<{ status: number; body: { to: string[]; subject: string; html: string; text: string } }> = [];
  let failFor = '';

  test.beforeAll(async () => {
    // A mail service that is down for the first attempt at the enquiry under
    // test, and up for everything else.
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        let body = { to: [], subject: '', html: '', text: '' };
        try { body = JSON.parse(raw); } catch { /* recorded as empty */ }
        const status = failFor && body.html.includes(failFor) ? 503 : 200;
        if (status === 503) failFor = '';
        received.push({ status, body });
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(status === 200 ? '{"id":"e2e"}' : '{"error":"down"}');
      });
    });
    await new Promise<void>((resolve) => server!.listen(MAIL_PORT, '127.0.0.1', resolve));
  });

  test.afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  });

  test('reaches the owner with labels and readable values, after the outbox retries a failure', async ({ page, request }) => {
    test.skip(!(await referenceAvailable(page)), 'the reference form needs QA_FIXTURES=on');
    test.setTimeout(150_000);
    await login(page);
    await page.goto('/admin/settings?group=contact');
    const recipient = page.getByRole('textbox', { name: /מייל לקבלת פניות/ });
    if ((await recipient.inputValue()) !== 'owner-e2e@example.com') {
      await recipient.fill('owner-e2e@example.com');
      await page.getByRole('button', { name: /שמירת יצירת קשר/ }).click();
      await expect(page.getByText(/נשמרה והאתר עודכן/)).toBeVisible({ timeout: 15000 });
    }

    const name = `מייל ${stamp()}`;
    failFor = name;
    await page.goto(REFERENCE);
    await scripted(page, 'qa-reference');
    await fillReference(page, name);
    await page.waitForTimeout(FILL_TIME_MS);
    await page.getByRole('button', { name: 'שליחת טופס הייחוס' }).click();
    await expect(page.locator('#qa-reference-sent')).toBeVisible();

    const attempts = () => received.filter((mail) => mail.body.html.includes(name));
    // The first delivery is tried at once, and fails.
    await expect.poll(() => attempts().map((mail) => mail.status), { timeout: 20_000 }).toEqual([503]);
    // The enquiry is in the inbox regardless.
    await page.goto(`/admin/inbox?search=${encodeURIComponent(name)}`);
    await expect(page.getByRole('link', { name }).first()).toBeVisible();

    // The outbox waits a minute before the second attempt; the scheduled job makes it.
    await page.waitForTimeout(61_000);
    const cron = await request.get('/api/cron', { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect(cron.status()).toBe(200);
    await expect.poll(() => attempts().map((mail) => mail.status), { timeout: 20_000 }).toEqual([503, 200]);

    const mail = attempts()[1]!.body;
    expect(mail.to).toEqual(['owner-e2e@example.com']);
    expect(mail.subject).toBe(`פנייה חדשה מהאתר – ${name}`);
    for (const label of ['שם מלא', 'מספר חדרים', 'תקציב משוער', 'השירותים שמעניינים אותך', 'אני כבר לקוח/ה', 'מועד לביקור']) {
      expect(mail.html).toContain(`>${label}</th>`);
    }
    expect(mail.html).toContain('תכנון ועיצוב<br>ביצוע');
    expect(mail.html).toContain('שורה ראשונה<br>שורה שנייה');
    expect(mail.html).not.toMatch(/>(fullName|rooms|services|existingCustomer)<\/th>/);
    expect(mail.text).toContain('תקציב משוער: 12,500 ₪');
    expect(mail.text).toContain('אני כבר לקוח/ה: כן');
    expect(mail.text).toContain('לשלוח לי סיכום במייל: לא');
    expect(mail.text).toContain('אזור: צפון');
  });
});
