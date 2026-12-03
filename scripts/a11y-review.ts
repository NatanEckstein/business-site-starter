/**
 * `npm run a11y:review` — A PACK FOR THE PERSON WHO CHECKS BY HAND.
 *
 * The automated suite says what it can measure. What remains is judgement:
 * does this alt text describe this image, does this heading say what follows,
 * does the page read in a sensible order. This tool does the gathering so the
 * person can spend their time judging. For one page of each template (the
 * same pages the suite discovers), it writes `a11y-review/index.html`:
 *
 *   • screenshots as designed, at 320px, with 200% text and spacing, and in
 *     high contrast — to look at side by side;
 *   • the page's outline as assistive technology meets it: title, language,
 *     headings (skips flagged), landmarks, every image with its alt text and a
 *     thumbnail, every link (vague, duplicate and new-window ones flagged),
 *     buttons, form fields (missing labels and autocomplete flagged), media,
 *     tables, passages in another language;
 *   • the keyboard focus order, as a list and as numbered badges on the page;
 *   • the accessibility tree (Playwright's ARIA snapshot) — roughly what a
 *     screen reader reads, in order;
 *   • axe's findings, including what it could not decide;
 *   • the manual checklist (`scripts/qa/manual-checklist.ts`), site-wide and
 *     per page — only the checks that apply to what the page contains — with a
 *     status and notes per check, kept in the browser, and exported as
 *     Markdown or JSON for the record (and for the accessibility statement).
 *
 * It is a working aid, not a verdict: nothing in it says the site conforms.
 *
 *   npm run a11y:review                         # the server at E2E_BASE_URL or 127.0.0.1:3000
 *   npm run a11y:review -- --base-url https://preview.example.com
 *   npm run a11y:review -- --samples 3          # up to three pages of each template
 *   npm run a11y:review -- --paths /,/contact   # just these pages
 *
 * Read-only: it only opens pages, as a visitor would.
 */
import './lib/load-env';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, request, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { criteriaOf, ENFORCED_BEST_PRACTICES, settle, WCAG_TAGS } from '../tests/e2e/helpers/axe';
import { discoverSite } from '../tests/e2e/helpers/discovery';
import { GENERIC_LINK_TEXT, PAGE_CHECKS, SITE_CHECKS, type ManualCheck, type PageFacts } from './qa/manual-checklist';

const PREFERENCES_KEY = 'site.a11y.v1';

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

interface Finding { id: string; impact: string | null; help: string; helpUrl: string; criteria: string[]; targets: string[] }

interface Review {
  path: string;
  url: string;
  template: string;
  reason: string;
  status: number;
  title: string;
  lang: string;
  dir: string;
  facts: PageFacts;
  headings: Array<{ level: number; text: string; flag: string }>;
  landmarks: Array<{ role: string; name: string }>;
  images: Array<{ index: number; src: string; alt: string | null; flags: string[]; shot?: string }>;
  links: Array<{ name: string; href: string; flags: string[] }>;
  buttons: Array<{ name: string; state: string; flags: string[] }>;
  fields: Array<{ label: string; type: string; required: boolean; autocomplete: string; flags: string[] }>;
  media: Array<{ kind: string; title: string; flags: string[] }>;
  tables: Array<{ caption: string; headers: number; rows: number }>;
  foreign: string[];
  focus: string[];
  aria: string;
  failing: Finding[];
  review: Finding[];
  shots: Array<{ label: string; file: string; alt: string }>;
}

/** Everything about the page that can be read from the DOM, in one pass. */
async function outline(page: Page) {
  return page.evaluate((generic) => {
    const hidden = (el: Element) => el.closest('[aria-hidden="true"], [inert]') !== null;
    const shown = (el: Element) => !hidden(el) && (el as HTMLElement).checkVisibility?.({ visibilityProperty: true }) !== false;
    const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const nameOf = (el: Element): string => {
      const by = el.getAttribute('aria-labelledby');
      if (by) {
        const value = by.split(/\s+/).map((id) => text(document.getElementById(id))).join(' ').trim();
        if (value) return value;
      }
      const label = el.getAttribute('aria-label')?.trim();
      if (label) return label;
      if (el instanceof HTMLImageElement) return el.alt;
      const labels = (el as HTMLInputElement).labels;
      if (labels?.length) return [...labels].map(text).join(' ').trim();
      const own = `${text(el)} ${[...el.querySelectorAll('img[alt]')].map((img) => (img as HTMLImageElement).alt).join(' ')}`.trim();
      return own || el.getAttribute('title') || el.getAttribute('placeholder') || '';
    };

    const headings: Array<{ level: number; text: string; flag: string }> = [];
    let previous = 0;
    for (const el of document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')) {
      if (hidden(el)) continue;
      const level = Number(el.getAttribute('aria-level') ?? el.tagName.slice(1)) || 2;
      const value = nameOf(el);
      const flag = !value ? 'כותרת ריקה' : previous && level > previous + 1 ? `דילוג מרמה ${previous} לרמה ${level}` : '';
      headings.push({ level, text: value, flag });
      previous = level;
    }
    if (headings.filter((heading) => heading.level === 1).length !== 1) {
      headings.unshift({ level: 0, text: '', flag: `בעמוד ${headings.filter((heading) => heading.level === 1).length} כותרות ראשיות (h1); צריכה להיות אחת` });
    }

    const implicit: Record<string, string> = { HEADER: 'banner', NAV: 'navigation', MAIN: 'main', ASIDE: 'complementary', FOOTER: 'contentinfo', SECTION: 'region', FORM: 'form', SEARCH: 'search' };
    const landmarks: Array<{ role: string; name: string }> = [];
    for (const el of document.querySelectorAll('header, nav, main, aside, footer, section, form, search, [role]')) {
      if (hidden(el)) continue;
      let role = el.getAttribute('role') ?? implicit[el.tagName] ?? '';
      if (!['banner', 'navigation', 'main', 'complementary', 'contentinfo', 'region', 'form', 'search'].includes(role)) continue;
      const labelled = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if ((role === 'region' || role === 'form') && !labelled) continue;
      if ((el.tagName === 'HEADER' || el.tagName === 'FOOTER') && !el.getAttribute('role') && el.parentElement?.closest('article, aside, main, nav, section')) continue;
      if (role === 'banner' && el.tagName !== 'HEADER' && !el.getAttribute('role')) role = '';
      landmarks.push({ role, name: labelled ? nameOf(el) : '' });
    }

    const imageSelector = 'img, svg[role="img"], [role="img"]';
    const images = [...document.querySelectorAll(imageSelector)].map((el, index) => ({ el, index })).filter(({ el }) => shown(el)).map(({ el, index }) => {
      const alt = el instanceof HTMLImageElement ? el.getAttribute('alt') : nameOf(el) || null;
      // Through Next's image optimiser the file is in the `url` parameter.
      const raw = el instanceof HTMLImageElement ? el.currentSrc || el.src : '';
      const original = raw ? new URL(raw, location.href).searchParams.get('url') ?? raw : '';
      const src = el instanceof HTMLImageElement ? original.split('?')[0]!.split('/').pop()!.slice(0, 60) : el.tagName.toLowerCase();
      const flags: string[] = [];
      // An empty alt is a decision, not a defect: the table shows it as decorative
      // and the checklist asks the reviewer to confirm it, without flagging it.
      if (alt === null) flags.push('אין alt כלל');
      else if (alt !== '') {
        if (/\.(png|jpe?g|gif|webp|avif|svg)$/i.test(alt) || /^(image|img|photo|picture|תמונה|תמונת)\b/i.test(alt)) flags.push('נראה כמו שם קובץ או "תמונה של…"');
        if (alt.length > 150) flags.push('ארוך מאוד: אולי מקומו בטקסט העמוד');
      }
      const link = el.closest('a');
      if (link && !alt && !nameOf(link)) flags.push('התמונה היא כל תוכן הקישור: בלי alt לקישור אין שם');
      return { index, src, alt, flags };
    });

    const linkEls = [...document.querySelectorAll('a[href]')].filter(shown);
    const byName = new Map<string, Set<string>>();
    const links = linkEls.map((el) => {
      const name = nameOf(el);
      const href = el.getAttribute('href') ?? '';
      byName.set(name.toLowerCase(), (byName.get(name.toLowerCase()) ?? new Set()).add(href));
      const flags: string[] = [];
      if (!name) flags.push('אין שם לקישור');
      if (generic.includes(name.toLowerCase().replace(/[.…»›<>\s]+$/g, '').trim())) flags.push('טקסט כללי: מובן רק מההקשר');
      if (el.getAttribute('target') === '_blank' && !/חלון חדש|לשונית חדשה|new (tab|window)|נפתח/i.test(name)) flags.push('נפתח בחלון חדש בלי לומר זאת');
      if (/\.(pdf|docx?|xlsx?|pptx?)(\?|#|$)/i.test(href)) flags.push('מסמך: האם המסמך עצמו נגיש?');
      return { name, href, flags };
    });
    for (const link of links) {
      if (link.name && (byName.get(link.name.toLowerCase())?.size ?? 0) > 1) link.flags.push('אותו טקסט מוביל ליעדים שונים');
    }

    const buttons = [...document.querySelectorAll('button, [role="button"], summary')].filter(shown).map((el) => {
      const name = nameOf(el);
      const state = ['aria-expanded', 'aria-pressed', 'aria-checked', 'aria-current'].map((attr) => el.getAttribute(attr) !== null ? `${attr}=${el.getAttribute(attr)}` : '').filter(Boolean).join(' ');
      return { name, state, flags: name ? [] : ['אין שם לכפתור'] };
    });

    const fields = [...document.querySelectorAll('input:not([type="hidden"]), select, textarea')].filter(shown).filter((el) => (el as HTMLElement).tabIndex !== -1).map((el) => {
      const input = el as HTMLInputElement;
      const label = nameOf(el);
      const type = el.tagName === 'INPUT' ? input.type : el.tagName.toLowerCase();
      const autocomplete = el.getAttribute('autocomplete') ?? '';
      const personal = ['email', 'tel'].includes(type) || /(^|[-_])(name|fullname|phone|tel|email|mail|address|city)([-_]|$)/i.test(`${input.name} ${el.id}`);
      const flags: string[] = [];
      if (!label) flags.push('אין תווית');
      else if (!input.labels?.length && !el.getAttribute('aria-labelledby') && !el.getAttribute('aria-label')) flags.push('התווית היא רק placeholder או title');
      if (personal && !autocomplete && !['checkbox', 'radio'].includes(type)) flags.push('פרט אישי בלי autocomplete (1.3.5)');
      return { label, type, required: input.required || el.getAttribute('aria-required') === 'true', autocomplete, flags };
    });

    const media = [...document.querySelectorAll('video, audio, iframe')].filter(shown).map((el) => {
      const flags: string[] = [];
      const kind = el.tagName.toLowerCase();
      if (kind === 'iframe' && !el.getAttribute('title')) flags.push('מסגרת בלי title');
      if (kind !== 'iframe' && !el.querySelector('track[kind="captions"], track[kind="subtitles"]')) flags.push('אין כתוביות במסמך: לבדוק אם יש בנגן');
      if (el.hasAttribute('autoplay')) flags.push('מתנגן מעצמו');
      if (kind !== 'iframe' && !el.hasAttribute('controls')) flags.push('בלי פקדים');
      return { kind, title: el.getAttribute('title') ?? el.getAttribute('aria-label') ?? (el as HTMLIFrameElement).src?.split('/')[2] ?? '', flags };
    });

    const tables = [...document.querySelectorAll('table')].filter(shown).map((el) => ({ caption: text(el.querySelector('caption')), headers: el.querySelectorAll('th').length, rows: el.querySelectorAll('tr').length }));

    const foreign: string[] = [];
    for (const el of document.querySelectorAll('main p, main li, main h1, main h2, main h3, main h4, main td, main th, main blockquote, main figcaption, main a')) {
      if (foreign.length >= 15 || hidden(el)) continue;
      const own = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? '').join(' ').trim();
      const latin = (own.match(/[A-Za-z]/g) ?? []).length;
      const letters = (own.match(/[A-Za-z֐-׿]/g) ?? []).length;
      if (own.length >= 12 && letters && latin / letters >= 0.6 && !el.closest('[lang]:not(html)')) foreign.push(own.slice(0, 120));
    }

    return {
      title: document.title,
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      headings, landmarks, images, links, buttons, fields, media, tables, foreign,
      triggers: document.querySelectorAll('[aria-expanded], [aria-haspopup]:not([aria-haspopup="false"]), summary').length,
    };
  }, GENERIC_LINK_TEXT);
}

/** Tab through the page; return the stops in order and draw them on a screenshot. */
async function focusOrder(page: Page, file: string): Promise<string[]> {
  const stops: Array<{ name: string; x: number; y: number }> = [];
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  for (let i = 0; i < 80; i += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const rect = el.getBoundingClientRect();
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
      return { name: `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''} "${name}"`, x: rect.right + scrollX, y: rect.top + scrollY };
    });
    if (!stop) break;
    if (stops.length && stops[0]!.name === stop.name && stops[0]!.y === stop.y) break;
    stops.push(stop);
  }
  await page.evaluate((points) => {
    window.scrollTo(0, 0);
    (document.activeElement as HTMLElement | null)?.blur?.();
    const layer = document.createElement('div');
    layer.id = '__a11y-review-focus';
    points.forEach((point, index) => {
      const badge = document.createElement('div');
      badge.textContent = String(index + 1);
      // Set through the CSSOM, which the site's style policy does not govern.
      Object.assign(badge.style, {
        position: 'absolute', left: `${Math.max(0, point.x - 12)}px`, top: `${Math.max(0, point.y - 12)}px`, zIndex: '2147483647',
        background: '#b00020', color: '#fff', font: 'bold 12px/22px Arial', minWidth: '22px', height: '22px', textAlign: 'center',
        borderRadius: '11px', border: '2px solid #fff', boxShadow: '0 0 0 1px #000', padding: '0 3px',
      });
      layer.appendChild(badge);
    });
    document.body.appendChild(layer);
  }, stops);
  await shoot(page, file);
  await page.evaluate(() => document.getElementById('__a11y-review-focus')?.remove());
  return stops.map((stop) => stop.name);
}

async function shoot(page: Page, file: string): Promise<void> {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const width = page.viewportSize()!.width;
  await page.screenshot({ path: file, type: 'jpeg', quality: 60, fullPage: height <= 9000, clip: height > 9000 ? { x: 0, y: 0, width, height: 9000 } : undefined });
}

async function review(page: Page, target: { path: string; template: string; reason: string }, out: string, index: number): Promise<Review> {
  const id = `p${index + 1}`;
  const file = (name: string) => path.join('img', `${id}-${name}.jpg`);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const response = await page.goto(target.path);
  await settle(page);
  await page.evaluate((key) => { try { localStorage.removeItem(key); } catch { /* blocked */ } }, PREFERENCES_KEY);

  const axe = await new AxeBuilder({ page }).withTags([...WCAG_TAGS, 'best-practice']).analyze();
  const toFinding = (rule: (typeof axe.violations)[number]): Finding => ({
    id: rule.id, impact: rule.impact ?? null, help: rule.help, helpUrl: rule.helpUrl, criteria: criteriaOf(rule.tags),
    targets: rule.nodes.slice(0, 5).map((node) => node.target.join(' ')),
  });
  const counts = (rule: { tags: string[]; id: string }) => rule.tags.some((tag) => WCAG_TAGS.includes(tag)) || ENFORCED_BEST_PRACTICES.includes(rule.id);

  const facts = await outline(page);
  const aria = (await page.locator('body').ariaSnapshot().catch(() => '')).slice(0, 40_000);

  const images: Review['images'] = [];
  for (const image of facts.images.slice(0, 30)) {
    const shot = file(`img${image.index}`);
    const ok = await page.locator('img, svg[role="img"], [role="img"]').nth(image.index)
      .screenshot({ path: path.join(out, shot), type: 'jpeg', quality: 60, timeout: 5000 }).then(() => true, () => false);
    images.push({ ...image, shot: ok ? shot : undefined });
  }

  const shots: Review['shots'] = [];
  await shoot(page, path.join(out, file('desktop')));
  shots.push({ label: 'כפי שעוצב, 1280px', file: file('desktop'), alt: `צילום מסך של ${target.path} ברוחב 1280 פיקסלים` });
  const focus = await focusOrder(page, path.join(out, file('focus')));

  await page.setViewportSize({ width: 320, height: 720 });
  await page.reload();
  await settle(page);
  await shoot(page, path.join(out, file('320')));
  shots.push({ label: 'טלפון צר, 320px', file: file('320'), alt: `צילום מסך של ${target.path} ברוחב 320 פיקסלים` });

  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [name, preferences, label] of [
    ['text', { text: 5, spacing: true }, 'טקסט 200% וריווח טקסט'],
    ['contrast', { contrast: true, links: true }, 'ניגודיות גבוהה והדגשת קישורים'],
  ] as const) {
    await page.evaluate(([key, value]) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* blocked */ } }, [PREFERENCES_KEY, preferences] as const);
    await page.reload();
    await settle(page);
    await shoot(page, path.join(out, file(name)));
    shots.push({ label, file: file(name), alt: `צילום מסך של ${target.path}: ${label}` });
  }
  await page.evaluate((key) => { try { localStorage.removeItem(key); } catch { /* blocked */ } }, PREFERENCES_KEY);

  const flagged = <T extends { flags: string[] }>(list: T[]) => list.filter((item) => item.flags.length).length;
  return {
    ...target,
    url: response?.url() ?? target.path,
    status: response?.status() ?? 0,
    title: facts.title, lang: facts.lang, dir: facts.dir,
    facts: {
      images: facts.images.length, links: facts.links.length, genericLinks: flagged(facts.links), fields: facts.fields.length,
      media: facts.media.length, tables: facts.tables.length, triggers: facts.triggers,
      documents: facts.links.filter((link) => link.flags.some((flag) => flag.startsWith('מסמך'))).length,
      foreignText: facts.foreign.length, newWindowLinks: facts.links.filter((link) => link.flags.some((flag) => flag.includes('חלון חדש'))).length,
    },
    headings: facts.headings, landmarks: facts.landmarks, images, links: facts.links, buttons: facts.buttons, fields: facts.fields,
    media: facts.media, tables: facts.tables, foreign: facts.foreign, focus, aria,
    failing: axe.violations.filter(counts).map(toFinding),
    review: [...axe.incomplete, ...axe.violations.filter((rule) => !counts(rule))].map(toFinding),
    shots,
  };
}

// ── The HTML ────────────────────────────────────────────────────────────────

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const flags = (list: string[]) => list.map((flag) => `<span class="flag">${esc(flag)}</span>`).join(' ');
const sc = (criteria: string[]) => (criteria.length ? `<span class="sc">WCAG ${criteria.map(esc).join(', ')}</span>` : '');

function checklist(scope: string, checks: ManualCheck[]): string {
  return `<div class="checks">${checks.map((check) => {
    const key = `${scope}::${check.id}`;
    const id = key.replace(/[^a-z0-9]+/gi, '-');
    return `<fieldset class="check" data-key="${esc(key)}" data-title="${esc(check.title)}" data-criteria="${esc(check.criteria.join(', '))}">
  <legend>${esc(check.title)} ${sc(check.criteria)}</legend>
  <p class="how">${esc(check.how)}</p>
  <div class="status" role="radiogroup" aria-label="תוצאה: ${esc(check.title)}">
    ${[['todo', 'לא נבדק'], ['pass', 'עובר'], ['fail', 'נכשל'], ['na', 'לא רלוונטי']].map(([value, label], i) =>
      `<label><input type="radio" name="${esc(id)}" value="${value}"${i === 0 ? ' checked' : ''}> ${label}</label>`).join('')}
  </div>
  <label class="notes">הערות <textarea name="${esc(id)}-notes" rows="2"></textarea></label>
</fieldset>`;
  }).join('\n')}</div>`;
}

function table(headers: string[], rows: string[][], caption: string): string {
  if (!rows.length) return `<p class="empty">${esc(caption)}: אין.</p>`;
  return `<div class="scroll"><table><caption>${esc(caption)} (${rows.length})</caption><thead><tr>${headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('\n')}</tbody></table></div>`;
}

function pageSection(item: Review, index: number): string {
  const id = `p${index + 1}`;
  const checks = PAGE_CHECKS.filter((check) => !check.appliesTo || check.appliesTo(item.facts));
  const flaggedLinks = item.links.filter((link) => link.flags.length);
  return `<section id="${id}" aria-labelledby="${id}-h" class="page">
<h2 id="${id}-h"><span dir="ltr">${esc(item.path)}</span></h2>
<p class="meta">תבנית <code dir="ltr">${esc(item.template)}</code> · נבחר כי: ${esc(item.reason)} · סטטוס ${item.status} · <a href="${esc(item.url)}">פתיחת העמוד</a></p>
<p class="meta">כותרת הלשונית: <strong>${esc(item.title) || '<span class="flag">אין כותרת</span>'}</strong> · lang="${esc(item.lang)}" dir="${esc(item.dir)}"</p>

<h3>בדיקות לעמוד הזה</h3>
${checklist(item.path, checks)}

<h3>צילומי מסך</h3>
<div class="shots">${item.shots.map((shot) => `<figure><a href="${esc(shot.file)}"><img src="${esc(shot.file)}" alt="${esc(shot.alt)}" loading="lazy"></a><figcaption>${esc(shot.label)}</figcaption></figure>`).join('')}</div>

<h3>מה axe מצא</h3>
${item.failing.length ? `<ul>${item.failing.map((f) => `<li><span class="flag">נכשל</span> <code>${esc(f.id)}</code> ${sc(f.criteria)} – ${esc(f.help)} (<a href="${esc(f.helpUrl)}">הסבר</a>)<br><code dir="ltr">${f.targets.map(esc).join('<br>')}</code></li>`).join('')}</ul>` : '<p>אין ממצאים חוסמים.</p>'}
${item.review.length ? `<p>לבדיקה ידנית (axe לא הכריע, או המלצה):</p><ul>${item.review.map((f) => `<li><code>${esc(f.id)}</code> – ${esc(f.help)}<br><code dir="ltr">${f.targets.map(esc).join('<br>')}</code></li>`).join('')}</ul>` : ''}

<h3>כותרות</h3>
<ol class="headings">${item.headings.map((h) => `<li class="l${h.level}">${h.level ? `<span class="lvl">h${h.level}</span> ` : ''}${esc(h.text)} ${h.flag ? `<span class="flag">${esc(h.flag)}</span>` : ''}</li>`).join('')}</ol>

<h3>אזורים (landmarks)</h3>
${table(['תפקיד', 'שם'], item.landmarks.map((l) => [`<code>${esc(l.role)}</code>`, esc(l.name) || '–']), 'אזורים')}

<h3>תמונות וטקסט חלופי</h3>
${table(['תמונה', 'קובץ', 'טקסט חלופי', 'לבדוק'], item.images.map((img) => [
    img.shot ? `<img class="thumb" src="${esc(img.shot)}" alt="תמונה ${img.index + 1} מהעמוד">` : '–',
    `<code dir="ltr">${esc(img.src)}</code>`, img.alt === null ? '<em>אין</em>' : img.alt === '' ? '<em>ריק (קישוטית)</em>' : esc(img.alt), flags(img.flags),
  ]), 'תמונות')}

<h3>קישורים</h3>
${table(['טקסט הקישור', 'יעד', 'לבדוק'], flaggedLinks.map((l) => [esc(l.name) || '<em>אין</em>', `<code dir="ltr">${esc(l.href)}</code>`, flags(l.flags)]), 'קישורים שכדאי להסתכל עליהם')}
<details><summary>כל הקישורים (${item.links.length})</summary>
${table(['טקסט הקישור', 'יעד'], item.links.map((l) => [esc(l.name) || '<em>אין</em>', `<code dir="ltr">${esc(l.href)}</code>`]), 'קישורים')}</details>

<details><summary>כפתורים (${item.buttons.length})</summary>
${table(['שם', 'מצב', 'לבדוק'], item.buttons.map((b) => [esc(b.name) || '<em>אין</em>', `<code dir="ltr">${esc(b.state)}</code>`, flags(b.flags)]), 'כפתורים')}</details>

${item.fields.length ? `<h3>שדות טופס</h3>${table(['תווית', 'סוג', 'חובה', 'autocomplete', 'לבדוק'], item.fields.map((f) => [esc(f.label) || '<em>אין</em>', `<code>${esc(f.type)}</code>`, f.required ? 'כן' : '', `<code dir="ltr">${esc(f.autocomplete)}</code>`, flags(f.flags)]), 'שדות')}` : ''}
${item.media.length ? `<h3>וידאו, שמע ומסגרות</h3>${table(['סוג', 'כותרת', 'לבדוק'], item.media.map((m) => [esc(m.kind), esc(m.title), flags(m.flags)]), 'מדיה')}` : ''}
${item.tables.length ? `<h3>טבלאות</h3>${table(['כיתוב', 'תאי כותרת', 'שורות'], item.tables.map((t) => [esc(t.caption) || '<em>אין</em>', String(t.headers), String(t.rows)]), 'טבלאות')}` : ''}
${item.foreign.length ? `<h3>קטעים שנראים בשפה אחרת, בלי lang</h3><ul>${item.foreign.map((text) => `<li dir="auto">${esc(text)}</li>`).join('')}</ul>` : ''}

<h3>סדר הפוקוס במקלדת</h3>
<details><summary>${item.focus.length} עצירות</summary><ol>${item.focus.map((stop) => `<li>${esc(stop)}</li>`).join('')}</ol></details>
<figure><a href="img/${id}-focus.jpg"><img src="img/${id}-focus.jpg" alt="מפת סדר הפוקוס של ${esc(item.path)}: מספרים אדומים על כל עצירה" loading="lazy" class="map"></a><figcaption>המספרים מראים את סדר המעבר ב-Tab.</figcaption></figure>

<h3>עץ הנגישות</h3>
<p>בערך מה שקורא מסך פוגש, לפי הסדר (Playwright ARIA snapshot). קורא מסך אמיתי עשוי להקריא אחרת.</p>
<details><summary>הצגה</summary><pre dir="ltr">${esc(item.aria)}</pre></details>
</section>`;
}

const STYLE = `
:root { --ink:#16181d; --muted:#4a505c; --line:#c9ced6; --bg:#fff; --alt:#f3f5f8; --brand:#1a4fb4; --flag:#8a1c00; --flagbg:#fff1ec; }
* { box-sizing: border-box; }
body { margin:0; font: 1rem/1.6 system-ui, "Segoe UI", Arial, sans-serif; color: var(--ink); background: var(--bg); }
.wrap { max-width: 72rem; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
a { color: var(--brand); }
:focus-visible { outline: 3px solid var(--brand); outline-offset: 2px; }
.skip { position:absolute; inset-inline-start:-999rem; } .skip:focus { inset-inline-start:1rem; top:1rem; background:#fff; padding:.5rem; }
h1 { font-size: 1.8rem; } h2 { font-size: 1.5rem; border-top: 3px solid var(--ink); padding-top: 1rem; margin-top: 3rem; } h3 { font-size: 1.15rem; margin-top: 2rem; }
.note { background: var(--alt); border-inline-start: 4px solid var(--brand); padding: .75rem 1rem; }
.meta { color: var(--muted); margin: .25rem 0; }
code { font-family: ui-monospace, Consolas, monospace; font-size: .9em; overflow-wrap: anywhere; }
.flag { display:inline-block; background: var(--flagbg); color: var(--flag); border:1px solid var(--flag); border-radius:.25rem; padding:0 .35rem; font-size:.85rem; margin:.1rem 0; }
.sc { color: var(--muted); font-size: .85rem; font-weight: normal; }
.checks { display:grid; gap:.75rem; }
.check { border:1px solid var(--line); border-radius:.4rem; padding:.5rem 1rem .75rem; }
.check legend { font-weight:bold; padding: 0 .25rem; }
.check .how { margin:.25rem 0 .5rem; color: var(--muted); }
.status { display:flex; flex-wrap:wrap; gap:.25rem 1rem; }
.status label { min-height: 1.5rem; display:inline-flex; align-items:center; gap:.3rem; }
.notes { display:block; margin-top:.5rem; } .notes textarea { display:block; width:100%; font:inherit; margin-top:.25rem; }
.check[data-state="pass"] { border-color:#1d6b35; } .check[data-state="fail"] { border-color: var(--flag); background: var(--flagbg); }
.shots { display:grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: 1rem; align-items:start; }
.shots img { width:100%; max-height: 28rem; object-fit: cover; object-position: top; border:1px solid var(--line); }
figure { margin:0; } figcaption { color: var(--muted); font-size:.9rem; }
img.map { max-width:100%; border:1px solid var(--line); }
img.thumb { max-width: 10rem; max-height: 7rem; border:1px solid var(--line); }
.scroll { overflow-x:auto; } table { border-collapse: collapse; width:100%; margin:.5rem 0; }
caption { text-align:start; font-weight:bold; padding:.25rem 0; }
th, td { border:1px solid var(--line); padding:.35rem .5rem; text-align:start; vertical-align:top; }
th { background: var(--alt); }
.headings { list-style:none; padding:0; } .headings li { padding:.1rem 0; }
${[1, 2, 3, 4, 5, 6].map((level) => `.headings .l${level} { padding-inline-start: ${(level - 1) * 1.5}rem; }`).join(' ')}
.lvl { font-family: ui-monospace, monospace; color: var(--muted); }
pre { white-space: pre-wrap; background: var(--alt); padding: 1rem; max-height: 40rem; overflow:auto; font-size:.85rem; }
.toolbar { display:flex; flex-wrap:wrap; gap:.5rem; } button { font:inherit; padding:.5rem 1rem; min-height:2.75rem; border:1px solid var(--ink); background:#fff; border-radius:.3rem; cursor:pointer; }
.empty { color: var(--muted); }
`;

const SCRIPT = `
(() => {
  const STORE = 'a11y-review:' + document.documentElement.dataset.site;
  const read = () => { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; } };
  const write = (value) => { try { localStorage.setItem(STORE, JSON.stringify(value)); } catch {} };
  const state = read();
  const checks = [...document.querySelectorAll('.check')];
  for (const check of checks) {
    const saved = state[check.dataset.key];
    const radios = check.querySelectorAll('input[type=radio]');
    const notes = check.querySelector('textarea');
    if (saved) {
      for (const radio of radios) radio.checked = radio.value === saved.status;
      notes.value = saved.notes || '';
      check.dataset.state = saved.status;
    }
    const save = () => {
      const status = [...radios].find((radio) => radio.checked)?.value || 'todo';
      check.dataset.state = status;
      state[check.dataset.key] = { status, notes: notes.value, at: new Date().toISOString().slice(0, 10) };
      write(state);
      progress();
    };
    for (const radio of radios) radio.addEventListener('change', save);
    notes.addEventListener('input', save);
  }
  const progress = () => {
    const done = checks.filter((check) => (check.dataset.state || 'todo') !== 'todo').length;
    const fail = checks.filter((check) => check.dataset.state === 'fail').length;
    document.getElementById('progress').textContent = done + ' מתוך ' + checks.length + ' בדיקות סומנו, ' + fail + ' נכשלו.';
  };
  progress();
  const labels = { todo: 'לא נבדק', pass: 'עובר', fail: 'נכשל', na: 'לא רלוונטי' };
  const rows = () => checks.map((check) => {
    const [scope] = check.dataset.key.split('::');
    const saved = state[check.dataset.key] || { status: 'todo', notes: '' };
    return { scope, check: check.dataset.title, criteria: check.dataset.criteria, status: saved.status, notes: saved.notes || '', date: saved.at || '' };
  });
  const download = (name, type, body) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([body], { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  document.getElementById('export-md').addEventListener('click', () => {
    const cell = (v) => String(v).replace(/\\|/g, '\\\\|').replace(/\\n/g, ' ');
    const lines = ['# בדיקת נגישות ידנית', '', 'אתר: ' + document.documentElement.dataset.site + ' · יוצא ב-' + new Date().toISOString().slice(0, 10), '',
      '| איפה | בדיקה | WCAG | תוצאה | הערות | תאריך |', '| --- | --- | --- | --- | --- | --- |',
      ...rows().map((r) => '| ' + [r.scope, r.check, r.criteria, labels[r.status], r.notes, r.date].map(cell).join(' | ') + ' |')];
    download('a11y-manual-review.md', 'text/markdown', lines.join('\\n'));
  });
  document.getElementById('export-json').addEventListener('click', () => download('a11y-manual-review.json', 'application/json', JSON.stringify(rows(), null, 2)));
  document.getElementById('clear').addEventListener('click', () => {
    if (!confirm('למחוק את כל הסימונים וההערות?')) return;
    write({}); location.reload();
  });
})();
`;

function render(base: string, reviews: Review[]): string {
  const generated = new Date().toISOString().slice(0, 16).replace('T', ' ');
  return `<!doctype html>
<html lang="he" dir="rtl" data-site="${esc(base)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>חבילת בדיקה ידנית לנגישות</title><style>${STYLE}</style></head>
<body><a class="skip" href="#main">דילוג לתוכן</a>
<main id="main" class="wrap">
<h1>חבילת בדיקה ידנית לנגישות</h1>
<p class="meta">אתר: <code dir="ltr">${esc(base)}</code> · נוצרה ב-<span dir="ltr">${esc(generated)}</span> (UTC) · ${reviews.length} עמודים, עמוד אחד מכל תבנית</p>
<p class="note"><strong>כלי עבודה, לא תעודה.</strong> החבילה אוספת את מה שאדם צריך לשפוט: תמונות וטקסט חלופי, כותרות, קישורים, סדר פוקוס, צילומי מסך במצבי הסרגל. הסימונים כאן הם עבודת הבודק. שום דבר בה, וגם לא מעבר של הבדיקות האוטומטיות, אינו קובע שהאתר עומד ב-WCAG 2.2 AA או בת״י 5568.</p>

<h2 id="how">איך עובדים עם החבילה</h2>
<ol>
<li>מתחילים בבדיקות של האתר כולו (למטה), על המסעות העיקריים: דף הבית, שירות, טופס יצירת קשר, הצהרת הנגישות.</li>
<li>עוברים על כל עמוד: קודם הדגלים האדומים, אחר כך הבדיקות שלו. לכל בדיקה מסמנים תוצאה ומוסיפים הערה.</li>
<li>הסימונים נשמרים בדפדפן הזה. בסוף מורידים את התוצאות (Markdown או JSON), שומרים עם תיעוד הפרויקט, ומעדכנים לפיהן את "הגדרות ← נגישות" – רק מה שנבדק בפועל.</li>
</ol>
<div class="toolbar"><button type="button" id="export-md">הורדת התוצאות (Markdown)</button><button type="button" id="export-json">הורדת התוצאות (JSON)</button><button type="button" id="clear">ניקוי הסימונים</button></div>
<p id="progress" role="status" aria-live="polite"></p>

<h2 id="at">קיצורי דרך לקוראי מסך</h2>
<div class="scroll"><table><caption>מה ללחוץ כדי לעבור לפי סוג רכיב</caption>
<thead><tr><th scope="col">מה</th><th scope="col">NVDA (Windows)</th><th scope="col">VoiceOver (Mac)</th><th scope="col">VoiceOver (iPhone) / TalkBack</th></tr></thead>
<tbody>
<tr><td>הפעלה</td><td>Ctrl+Alt+N</td><td>Cmd+F5</td><td>הגדרות ← נגישות</td></tr>
<tr><td>כותרות</td><td>H / Shift+H</td><td>VO+Cmd+H</td><td>רוטור / בקרות קריאה: כותרות, החלקה למטה</td></tr>
<tr><td>אזורים</td><td>D</td><td>VO+U ← אזורים</td><td>רוטור: אזורים</td></tr>
<tr><td>קישורים</td><td>K, רשימה: Insert+F7</td><td>VO+U ← קישורים</td><td>רוטור: קישורים</td></tr>
<tr><td>שדות טופס</td><td>F</td><td>VO+Cmd+J</td><td>רוטור: פקדי טופס</td></tr>
<tr><td>טבלאות</td><td>T, תאים: Ctrl+Alt+חצים</td><td>VO+Cmd+T</td><td>רוטור: טבלאות</td></tr>
</tbody></table></div>

<h2 id="site">בדיקות לאתר כולו</h2>
${checklist('האתר כולו', SITE_CHECKS)}

<h2 id="pages">העמודים</h2>
${table(['עמוד', 'תבנית', 'דגלים', 'axe'], reviews.map((item, index) => {
    const count = [...item.images, ...item.links, ...item.buttons, ...item.fields, ...item.media].filter((x) => x.flags.length).length + item.headings.filter((h) => h.flag).length + item.foreign.length;
    return [`<a href="#p${index + 1}" dir="ltr">${esc(item.path)}</a>`, `<code dir="ltr">${esc(item.template)}</code>`, String(count), item.failing.length ? `<span class="flag">${item.failing.length} נכשלו</span>` : '✓'];
  }), 'העמודים בחבילה')}
${reviews.map(pageSection).join('\n')}
</main>
<script>${SCRIPT}</script>
</body></html>`;
}

async function main(): Promise<void> {
  const base = (option('base-url') ?? process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
  const out = path.resolve(option('out') ?? 'a11y-review');
  const perTemplate = Number(option('samples') ?? 1);
  const only = option('paths')?.split(',').map((item) => item.trim()).filter(Boolean);

  const api = await request.newContext({ baseURL: base });
  const health = await api.get('/').catch(() => null);
  if (!health || health.status() >= 500) {
    console.error(`האתר לא עונה ב-${base}. הפעילו אותו (npm run dev, או npm run build && npm run start) או ציינו --base-url.`);
    process.exit(1);
  }
  console.info(`מאתר את העמודים של ${base}…`);
  const discovery = await discoverSite(api, { baseURL: base });
  await api.dispose();

  const targets = only
    ? only.map((item) => ({ path: item, template: 'נבחר ידנית', reason: '--paths' }))
    : [
      ...discovery.templates.flatMap((template) => template.samples.slice(0, perTemplate).map((sample) => ({ path: sample.path, template: template.pattern, reason: sample.reason }))),
      ...discovery.extra.map((sample) => ({ path: sample.path, template: 'extraPaths', reason: sample.reason })),
    ];

  rmSync(out, { recursive: true, force: true });
  mkdirSync(path.join(out, 'img'), { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined });
  const context = await browser.newContext({ baseURL: base, locale: 'he-IL' });
  // tsx keeps function names with a helper the page does not have; functions
  // sent to the page call it, so give the page a harmless one.
  await context.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');
  const page = await context.newPage();
  const reviews: Review[] = [];
  try {
    for (const [index, target] of targets.entries()) {
      console.info(`  ${index + 1}/${targets.length} ${target.path}`);
      reviews.push(await review(page, target, out, index));
    }
  } finally {
    await browser.close();
  }
  writeFileSync(path.join(out, 'index.html'), render(base, reviews));
  const blocking = reviews.reduce((sum, item) => sum + item.failing.length, 0);
  console.info(`\nחבילת הבדיקה הידנית: ${path.join(out, 'index.html')} (${reviews.length} עמודים${blocking ? `, ${blocking} ממצאי axe חוסמים` : ''}).`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
