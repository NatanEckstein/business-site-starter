import { request as playwrightRequest, type Locator, type Page, type TestInfo } from '@playwright/test';
import { audit, settle, type AuditOptions, type AuditResult } from './axe';
import { discoverSite, type Discovery } from './discovery';

/**
 * CHECKS THAT DRIVE THE PAGE, NOT ONLY READ IT.
 *
 * axe looks at a page as it is. Most of what goes wrong for a keyboard or
 * screen-reader user happens when something changes: a menu opens, a form
 * refuses what was typed, focus lands somewhere. These helpers find the
 * interactive parts of any page by their roles and attributes — not by this
 * site's class names — so a component a site adds is exercised without a new
 * test. Each returns the problems it saw as sentences, for a soft assertion.
 */

// ── Discovery, once per worker ─────────────────────────────────────────────

let cached: Promise<Discovery> | null = null;

/** The site's pages and the samples to scan, found once per worker process. */
export function siteDiscovery(baseURL: string): Promise<Discovery> {
  if (!cached) {
    cached = (async () => {
      const context = await playwrightRequest.newContext({ baseURL });
      try { return await discoverSite(context, { baseURL }); } finally { await context.dispose(); }
    })();
  }
  return cached;
}

// ── The visitor's adjustments ───────────────────────────────────────────────

export const PREFERENCES_KEY = 'site.a11y.v1';
export const ALL_ON = { text: 3, contrast: true, links: true, motion: true, spacing: true, font: true };

/** Store toolbar preferences for this origin (the page must already be on the site). */
export async function setPreferences(page: Page, value: Record<string, unknown> | null): Promise<void> {
  await page.evaluate(([key, stored]) => {
    if (stored === null) localStorage.removeItem(key as string);
    else localStorage.setItem(key as string, JSON.stringify(stored));
  }, [PREFERENCES_KEY, value] as const);
}

/** Pixels the page scrolls sideways. More than 0 fails WCAG 1.4.10 at 320px. */
export const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// ── Keyboard ────────────────────────────────────────────────────────────────

export interface KeyboardWalk {
  problems: string[];
  /** Distinct elements focus reached. */
  stops: number;
  /** The first element Tab reached. */
  first: { name: string; skipTarget: string | null; targetExists: boolean } | null;
  /** Whether the walk got past the last element (so unreachable elements can be named). */
  complete: boolean;
}

/**
 * Press Tab through the page and check every stop: a visible focus ring
 * (2.4.7), not hidden under a sticky header or a floating button (2.4.11), no
 * element that keeps focus (2.1.2), and — when the walk reaches the end —
 * every visible control reachable (2.1.1).
 */
export async function keyboardWalk(page: Page, maxStops = 80): Promise<KeyboardWalk> {
  await page.evaluate(() => {
    (window as unknown as { __walked: Set<Element> }).__walked = new Set();
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
  const problems: string[] = [];
  let first: KeyboardWalk['first'] = null;
  let previous = '';
  let repeats = 0;
  let complete = false;
  let presses = 0;
  for (; presses < maxStops; presses += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el === document.documentElement) return null;
      (window as unknown as { __walked: Set<Element> }).__walked.add(el);
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const x = Math.min(Math.max(rect.left + rect.width / 2, 1), innerWidth - 1);
      const y = Math.min(Math.max(rect.top + rect.height / 2, 1), innerHeight - 1);
      const top = document.elementFromPoint(x, y);
      const hiddenByDesign = el.matches('.sr-only, .focus\\:not-sr-only') || el.closest('[aria-hidden="true"]') !== null;
      const href = el.getAttribute('href') ?? '';
      const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      const path: string[] = [];
      for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
        path.unshift(`${node.tagName.toLowerCase()}:${[...(node.parentElement?.children ?? [])].indexOf(node)}`);
      }
      return {
        id: path.join('/'),
        name: `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : ''} "${label}"`,
        ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0,
        inViewport: rect.bottom > 0 && rect.top < innerHeight,
        covered: !hiddenByDesign && rect.width > 0 && Boolean(top) && !el.contains(top) && !top!.contains(el),
        coveredBy: top ? `${top.tagName.toLowerCase()}.${String(top.className).slice(0, 40)}` : '',
        skipTarget: href.startsWith('#') ? href.slice(1) : null,
        targetExists: href.startsWith('#') && href.length > 1 ? document.getElementById(decodeURIComponent(href.slice(1))) !== null : false,
      };
    });
    if (!stop) {
      if (presses > 0) { complete = true; break; }
      continue;
    }
    if (!first) first = { name: stop.name, skipTarget: stop.skipTarget, targetExists: stop.targetExists };
    if (stop.id === previous) {
      repeats += 1;
      if (repeats >= 2) { problems.push(`focus is stuck on ${stop.name}: Tab does not move it (2.1.2)`); break; }
      continue;
    }
    repeats = 0;
    previous = stop.id;
    if (!stop.ring) problems.push(`no visible focus ring on ${stop.name} (2.4.7)`);
    if (stop.inViewport && stop.covered) problems.push(`${stop.name} is hidden under ${stop.coveredBy} when focused (2.4.11)`);
  }

  if (complete) {
    const unreachable = await page.evaluate(() => {
      const walked = (window as unknown as { __walked: Set<Element> }).__walked;
      const selector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"], audio[controls], video[controls]';
      const radioGroupsReached = new Set([...walked].filter((el) => el instanceof HTMLInputElement && el.type === 'radio').map((el) => (el as HTMLInputElement).name));
      return [...document.querySelectorAll<HTMLElement>(selector)]
        .filter((el) => !walked.has(el))
        .filter((el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && !el.closest('[inert], [aria-hidden="true"]'))
        .filter((el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0)
        .filter((el) => !(el instanceof HTMLInputElement && el.type === 'radio' && radioGroupsReached.has(el.name)))
        .map((el) => `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`);
    });
    for (const name of unreachable) problems.push(`${name} cannot be reached with Tab (2.1.1)`);
  }
  const stops = await page.evaluate(() => (window as unknown as { __walked: Set<Element> }).__walked.size);
  return { problems, stops, first, complete };
}

// ── Things that open and close ──────────────────────────────────────────────

const TRIGGERS = 'button[aria-expanded], [role="button"][aria-expanded], summary, button[aria-haspopup]:not([aria-haspopup="false"])';

export interface Trigger {
  index: number;
  /** Identity across pages: what it controls, else its component and name. */
  key: string;
  name: string;
}

/** Every visible disclosure, menu button and dialog trigger on the page. */
export async function findTriggers(page: Page): Promise<Trigger[]> {
  return page.evaluate((selector) => [...document.querySelectorAll<HTMLElement>(selector)].map((el, index) => {
    const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
    const controls = el.getAttribute('aria-controls');
    const key = controls
      ? `controls #${controls}`
      : el.tagName === 'SUMMARY'
        ? `summary in details.${String(el.parentElement?.className ?? '').split(/\s+/).slice(0, 3).join('.')}`
        : `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).slice(0, 3).join('.')} "${name}"`;
    const visible = el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0;
    return { index, key, name, visible };
  }).filter((trigger) => trigger.visible).map(({ index, key, name }) => ({ index, key, name })), TRIGGERS);
}

/**
 * Open one trigger from the keyboard, check what it opened, scan the page in
 * that state, and close it again. A dialog must take focus, close on Escape
 * and give focus back to its trigger; a disclosure must say it is expanded,
 * and close again with Enter.
 */
export async function exerciseTrigger(page: Page, testInfo: TestInfo, trigger: Trigger, where: string, options: AuditOptions = {}): Promise<{ problems: string[]; scan: AuditResult }> {
  const problems: string[] = [];
  const locator = page.locator(TRIGGERS).nth(trigger.index);
  const isSummary = await locator.evaluate((el) => el.tagName === 'SUMMARY');
  const hadExpanded = (await locator.getAttribute('aria-expanded')) !== null;
  const controls = await locator.getAttribute('aria-controls');
  const dialogsBefore = await page.locator('[role="dialog"]:visible, dialog[open]').count();

  // Opened from the keyboard, as a keyboard user would (2.1.1) — which also
  // reaches triggers that are visible only on focus, like a skip-style shortcut.
  await locator.focus({ timeout: 5000 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  await settle(page);

  if (isSummary) {
    if (!(await locator.evaluate((el) => (el.parentElement as HTMLDetailsElement | null)?.open === true))) problems.push(`"${trigger.name}" did not open its details`);
  } else if (hadExpanded && (await locator.getAttribute('aria-expanded')) !== 'true') {
    problems.push(`"${trigger.name}" opened something but aria-expanded did not become true (4.1.2)`);
  }
  let opened: Locator | null = controls ? page.locator(`[id="${controls}"]`) : null;
  if (opened && !(await opened.isVisible())) {
    problems.push(`"${trigger.name}" controls #${controls}, which is not visible after opening`);
    opened = null;
  }
  const dialog = page.locator('[role="dialog"]:visible, dialog[open]');
  const isDialog = (await dialog.count()) > dialogsBefore
    || (opened !== null && (await opened.evaluate((el) => el.matches('[role="dialog"], dialog') || el.querySelector('[role="dialog"]') !== null)));

  const scan = await audit(page, testInfo, `${where} with "${trigger.name}" open (${testInfo.project.name})`, { ...options, state: `"${trigger.name}" open` });

  for (const held of await locator.evaluate(fixedHeldByAncestor)) {
    problems.push(`"${trigger.name}" opened ${held.element}, which is position: fixed but is placed inside ${held.ancestor} (${held.cause}) instead of on the screen`);
  }

  if (isDialog) {
    const focusInside = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"], dialog')));
    if (!focusInside) problems.push(`"${trigger.name}" opened a dialog but focus did not move into it (2.4.3)`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    if ((await dialog.count()) > dialogsBefore) problems.push(`the dialog "${trigger.name}" opened does not close on Escape`);
    else if (!(await locator.evaluate((el) => el === document.activeElement || el.contains(document.activeElement)))) {
      // The same dialog may have another trigger (the toolbar has two); focus going back to either is right.
      const backToATrigger = await page.evaluate((selector) => document.activeElement?.matches(selector) ?? false, TRIGGERS);
      if (!backToATrigger) problems.push(`after Escape, focus did not return to "${trigger.name}" (2.4.3)`);
    }
  } else {
    await locator.focus({ timeout: 5000 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    if (!isSummary && hadExpanded && (await locator.getAttribute('aria-expanded')) !== 'false') problems.push(`"${trigger.name}" did not close again from the keyboard (aria-expanded is not "false")`);
  }
  return { problems, scan };
}

// ── Fixed layers ───────────────────────────────────────────────────────────

/** Every `position: fixed` element on the page as it is, placed against an ancestor instead of the screen. */
export async function fixedLayersHeld(page: Page): Promise<string[]> {
  return (await page.evaluate(fixedHeldByAncestor, null))
    .map((held) => `${held.element} is position: fixed but is placed inside ${held.ancestor} (${held.cause}) instead of on the screen`);
}

/**
 * The `position: fixed` elements placed against an ancestor instead of the
 * screen: in what `trigger` opened (every open dialog, what it controls, its
 * `<details>`, and a fixed wrapper around any of them), or, without a trigger,
 * on the whole page. A transform, filter or backdrop-filter (and a few others)
 * on an ancestor makes that ancestor their containing block: a full-screen
 * menu inside a blurred sticky header opens squeezed into the header's strip,
 * a floating button inside a transformed wrapper scrolls away with it — still
 * visible, focusable and clean under axe, and of no use. The browser says
 * which: a fixed element's `offsetParent` is null unless an ancestor holds it.
 * Runs in the page.
 */
function fixedHeldByAncestor(trigger: Element | null): Array<{ element: string; ancestor: string; cause: string }> {
  const name = (el: Element) => `<${el.tagName.toLowerCase()}${el.id ? ` id="${el.id}"` : el.classList.length ? ` class="${[...el.classList].slice(0, 3).join(' ')}"` : ''}>`;
  const causeOf = (style: CSSStyleDeclaration): string | null => {
    for (const property of ['transform', 'translate', 'rotate', 'scale', 'perspective', 'filter', 'backdrop-filter']) {
      const value = style.getPropertyValue(property);
      if (value && value !== 'none') return `${property}: ${value}`;
    }
    if (/\b(layout|paint|strict|content)\b/.test(style.contain)) return `contain: ${style.contain}`;
    const visibility = style.getPropertyValue('content-visibility');
    if (visibility && visibility !== 'visible') return `content-visibility: ${visibility}`;
    if (/\b(transform|translate|rotate|scale|perspective|filter|backdrop-filter)\b/.test(style.willChange)) return `will-change: ${style.willChange}`;
    return null;
  };
  const controls = trigger?.getAttribute('aria-controls');
  const roots = trigger
    ? [...document.querySelectorAll('[role="dialog"], dialog[open]'), controls ? document.getElementById(controls) : null, trigger.tagName === 'SUMMARY' ? trigger.parentElement : null]
    : [document.body];
  const fixed = new Set<Element>();
  for (const root of roots) {
    if (!root) continue;
    for (const el of [root, ...root.querySelectorAll('*')]) if (getComputedStyle(el).position === 'fixed') fixed.add(el);
    // What opened may not be fixed itself but sit in a fixed wrapper.
    for (let up = root.parentElement; up; up = up.parentElement) if (getComputedStyle(up).position === 'fixed') { fixed.add(up); break; }
  }
  const found: Array<{ element: string; ancestor: string; cause: string }> = [];
  for (const el of fixed) {
    // Null as well for what is not shown (display: none) and for the top layer (a modal <dialog>, an open popover).
    const holder = el instanceof HTMLElement ? el.offsetParent : null;
    if (!holder) continue;
    let held = { element: name(el), ancestor: name(holder), cause: 'it holds fixed elements' };
    for (let up = el.parentElement; up; up = up.parentElement) {
      const cause = causeOf(getComputedStyle(up));
      if (cause) { held = { ...held, ancestor: name(up), cause }; break; }
    }
    found.push(held);
  }
  return found;
}

// ── Forms ──────────────────────────────────────────────────────────────────

export interface FoundForm {
  index: number;
  key: string;
  required: number;
}

/** Every form on the page with a submit button, and how many of its fields are required. */
export async function findForms(page: Page): Promise<FoundForm[]> {
  return page.evaluate(() => [...document.querySelectorAll('form')].map((form, index) => ({
    index,
    key: form.getAttribute('data-site-form') ?? (form.getAttribute('action') || `form ${index + 1}`),
    required: form.querySelectorAll('[required], [aria-required="true"]').length,
    submittable: form.querySelector('button[type="submit"], input[type="submit"], button:not([type])') !== null,
    visible: form.checkVisibility(),
  })).filter((form) => form.submittable && form.visible).map(({ index, key, required }) => ({ index, key, required })));
}

/**
 * Send a form with nothing filled in and check how it answers: the visitor is
 * not sent anywhere, each missing field is marked invalid (3.3.1) with its
 * error linked to it (1.3.1), and the errors are either focused or announced
 * (4.1.3). Then the error state is scanned. Nothing is sent: a form with no
 * required field is skipped rather than submitted.
 */
export async function checkFormErrors(page: Page, testInfo: TestInfo, form: FoundForm, where: string, options: AuditOptions = {}): Promise<{ problems: string[]; notes: string[]; scan: AuditResult | null }> {
  const problems: string[] = [];
  const notes: string[] = [];
  if (form.required === 0) return { problems, notes: [`${form.key}: no required field, so it was not sent empty`], scan: null };
  const element = page.locator('form').nth(form.index);
  const before = page.url();
  await element.locator('button[type="submit"], input[type="submit"], button:not([type])').last().click();
  await page.waitForTimeout(400);
  if (page.url() !== before) {
    problems.push(`${form.key}: sending it empty left the page (${page.url()})`);
    return { problems, notes, scan: null };
  }
  await element.locator('[aria-invalid="true"]').first().waitFor({ timeout: 3000 }).catch(() => undefined);
  const state = await element.evaluate((formEl: HTMLFormElement) => {
    const invalid = [...formEl.querySelectorAll<HTMLElement>('[aria-invalid="true"]')];
    const nameOf = (el: Element) => el.getAttribute('name') ?? el.id ?? el.tagName.toLowerCase();
    const unlinked = invalid.filter((el) => {
      const ids = `${el.getAttribute('aria-describedby') ?? ''} ${el.getAttribute('aria-errormessage') ?? ''}`.split(/\s+/).filter(Boolean);
      const own = el.closest('fieldset')?.getAttribute('aria-describedby')?.split(/\s+/) ?? [];
      return ![...ids, ...own].some((id) => (document.getElementById(id)?.textContent ?? '').trim().length > 0);
    }).map(nameOf);
    const active = document.activeElement;
    const focusOnErrors = Boolean(active && active !== document.body && (invalid.includes(active as HTMLElement) || active.closest('[role="alert"]') || (formEl.contains(active) && active.getAttribute('tabindex') === '-1')));
    const announced = [...document.querySelectorAll('[role="alert"], [aria-live="assertive"], [aria-live="polite"]')].some((el) => (el.textContent ?? '').trim().length > 0);
    return { invalid: invalid.length, unlinked, focusOnErrors, announced, native: !formEl.noValidate && !formEl.checkValidity() };
  });
  if (state.invalid === 0) {
    if (state.native) notes.push(`${form.key}: relies on the browser's own validation bubbles — check by hand that they are announced`);
    else problems.push(`${form.key}: sent empty, nothing marks the missing fields (3.3.1)`);
  }
  if (state.unlinked.length) problems.push(`${form.key}: the error of ${state.unlinked.join(', ')} is not linked to the field (aria-describedby) (1.3.1, 3.3.1)`);
  if (state.invalid > 0 && !state.focusOnErrors && !state.announced) problems.push(`${form.key}: errors are neither focused nor announced (4.1.3)`);
  const scan = await audit(page, testInfo, `${where}, ${form.key} with errors (${testInfo.project.name})`, { ...options, state: `${form.key}: errors shown` });
  return { problems, notes, scan };
}

// ── Tabs ───────────────────────────────────────────────────────────────────

/**
 * Every tab list on the page follows the ARIA pattern: each tab controls a
 * panel, and the arrow keys move between tabs (in a right-to-left page,
 * ArrowLeft is the next tab).
 */
export async function checkTablists(page: Page): Promise<string[]> {
  const problems: string[] = [];
  const lists = page.locator('[role="tablist"]:visible');
  for (let i = 0; i < (await lists.count()); i += 1) {
    const tabs = lists.nth(i).locator('[role="tab"]');
    const count = await tabs.count();
    if (count < 2) continue;
    for (let t = 0; t < count; t += 1) {
      const controls = await tabs.nth(t).getAttribute('aria-controls');
      if (!controls || (await page.locator(`[id="${controls}"][role="tabpanel"]`).count()) === 0) problems.push(`tab "${(await tabs.nth(t).textContent())?.trim()}" does not control a tabpanel`);
    }
    const selected = Math.max(0, await tabs.evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-selected') === 'true')));
    await tabs.nth(selected).focus();
    const rtl = await page.evaluate(() => getComputedStyle(document.documentElement).direction === 'rtl');
    await page.keyboard.press(rtl ? 'ArrowLeft' : 'ArrowRight');
    const moved = await tabs.evaluateAll((els, from) => els.findIndex((el) => el === document.activeElement) !== from, selected);
    if (!moved) problems.push(`the arrow keys do not move between the tabs of tab list ${i + 1}`);
  }
  return problems;
}
