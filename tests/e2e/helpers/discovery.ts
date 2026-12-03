import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { APIRequestContext } from '@playwright/test';
import { accessibilityChecks, type AccessibilityChecks } from '../../../src/site/accessibility-checks';

/**
 * WHICH PAGES TO CHECK, FOUND RATHER THAN LISTED.
 *
 * A hand-kept list of pages goes stale the day a page is added. Here the
 * list is derived, in three layers:
 *
 *   1. Templates — every `page.tsx` under `src/app/(site)` is a template
 *      (`/blog/[slug]`), read from the file system. A new page file is a new
 *      template to check, and a template nothing can be found for fails the
 *      coverage test instead of passing silently.
 *   2. Addresses — collected from the engine's inventory of published entries
 *      (`/qa/inventory`, test environments only), the sitemap, a crawl of the
 *      site's own links from the home page and every fixed route, and
 *      `extraPaths` in `src/site/accessibility-checks.ts`. Each address is
 *      matched to its template the way Next.js matches it.
 *   3. Samples — a static template has one address. A dynamic one may have
 *      hundreds that share one layout, so a few are chosen to cover what
 *      varies: the page with the most kinds of content, the sparsest one (empty
 *      states), any page that adds an element the others lack (a table, a
 *      video, a form), the longest. `A11Y_FULL_SCAN=1` scans them all.
 *
 * Nothing here imports Playwright at run time: the same code serves the
 * browser suite, the review pack (`npm run a11y:review`) and the unit tests.
 */

export interface PageTemplate {
  /** The route as Next.js names it: '/', '/blog/[slug]'. */
  pattern: string;
  /** The file that renders it, relative to the repository. */
  file: string;
  dynamic: boolean;
}

/** The not-found page: not a route of its own, but every unknown address renders it. */
export const NOT_FOUND_TEMPLATE: PageTemplate = { pattern: '(404)', file: 'src/app/not-found.tsx', dynamic: false };
export const NOT_FOUND_SAMPLE = '/definitely-not-a-page';

const PAGE_FILE = /^page\.(tsx|ts|jsx|js|mdx)$/;

/**
 * Every page file under `root`, as route patterns. Route groups `(name)` add
 * nothing to the address; private folders (`_name`), parallel slots (`@name`)
 * and intercepting routes (`(.)name`) are not pages of their own.
 */
export function pageTemplates(root = 'src/app/(site)', prefix = ''): PageTemplate[] {
  const base = path.resolve(process.cwd(), root);
  const out: PageTemplate[] = [];
  const walk = (dir: string, segments: string[]) => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name.startsWith('_') || name.startsWith('@') || /^\(\.+\)/.test(name)) continue;
        walk(full, /^\(.*\)$/.test(name) ? segments : [...segments, name]);
      } else if (PAGE_FILE.test(name)) {
        const pattern = `${prefix}/${segments.join('/')}`.replace(/\/+$/, '') || '/';
        out.push({ pattern, file: path.relative(process.cwd(), full).split(path.sep).join('/'), dynamic: segments.some((s) => s.startsWith('[')) });
      }
    }
  };
  walk(base, []);
  return out.sort((a, b) => a.pattern.localeCompare(b.pattern));
}

/** One score per segment: a static segment beats a dynamic one, which beats a catch-all — as in Next.js. */
function segmentScores(pattern: string, pathname: string): number[] | null {
  const want = pattern.split('/').filter(Boolean);
  const have = pathname.split('/').filter(Boolean);
  const scores: number[] = [];
  for (let i = 0; i < want.length; i += 1) {
    const segment = want[i]!;
    if (/^\[\[\.\.\..+\]\]$/.test(segment)) return [...scores, 0];
    if (/^\[\.\.\..+\]$/.test(segment)) return have.length > i ? [...scores, 1] : null;
    if (i >= have.length) return null;
    if (/^\[.+\]$/.test(segment)) scores.push(2);
    else if (segment === have[i]) scores.push(3);
    else return null;
  }
  return want.length === have.length ? scores : null;
}

/** The template that renders an address, or null when no page file does. */
export function matchTemplate<T extends Pick<PageTemplate, 'pattern'>>(pathname: string, templates: readonly T[]): T | null {
  let best: { template: T; scores: number[] } | null = null;
  for (const template of templates) {
    const scores = segmentScores(template.pattern, pathname);
    if (!scores) continue;
    if (!best || compareScores(scores, best.scores) > 0) best = { template, scores };
  }
  return best?.template ?? null;
}

function compareScores(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? -1) - (b[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Whether an address belongs to the engine or to a file rather than to a page of the site. */
const ENGINE_SEGMENTS = new Set(['admin', 'api', '_next', 'og', 'qa', 'fonts', '.well-known']);
export function isSitePage(pathname: string): boolean {
  const first = pathname.split('/').filter(Boolean)[0];
  if (first && ENGINE_SEGMENTS.has(first)) return false;
  return !/\.[a-z0-9]{2,5}$/i.test(pathname);
}

/** A same-origin link as a page address (no query, no fragment), or null. */
export function normalisePath(href: string, origin: string): string | null {
  const raw = href.replace(/&amp;/g, '&').trim();
  if (!raw || raw.startsWith('#') || /^(mailto|tel|sms|javascript|data|whatsapp):/i.test(raw)) return null;
  let url: URL;
  try { url = new URL(raw, origin); } catch { return null; }
  if (url.origin !== new URL(origin).origin) return null;
  let pathname = url.pathname;
  try { pathname = decodeURI(pathname); } catch { /* keep it encoded */ }
  pathname = pathname.replace(/\/+$/, '') || '/';
  return isSitePage(pathname) ? pathname : null;
}

// ── What a page contains ───────────────────────────────────────────────────

export interface PageFeatures {
  /** Kinds of content in the page's <main>: element names, roles, input types, decorative images… */
  features: Set<string>;
  /** Characters of text in <main>. */
  textLength: number;
}

const VOID_OR_NOISE = new Set(['main', 'div', 'span', 'path', 'g', 'br', 'wbr', 'source', 'template', 'noscript', 'script', 'style']);

/**
 * What kinds of content an HTML page holds, read from the server's markup.
 * Coarse on purpose: two blog posts with the same kinds of content render
 * through the same code, so one of them says what the other would.
 */
export function pageFeatures(html: string): PageFeatures {
  const main = /<main\b[\s\S]*<\/main>/i.exec(html)?.[0] ?? html;
  const features = new Set<string>();
  for (const match of main.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
    const tag = match[1]!.toLowerCase();
    const attributes = match[2] ?? '';
    if (!VOID_OR_NOISE.has(tag)) features.add(tag);
    const role = /\brole="([^"]+)"/.exec(attributes)?.[1];
    if (role) features.add(`role=${role}`);
    if (tag === 'input') features.add(`input[type=${/\btype="([^"]+)"/.exec(attributes)?.[1] ?? 'text'}]`);
    if (tag === 'img') features.add(/\balt=""/.test(attributes) ? 'img (decorative)' : 'img (described)');
    if (/\baria-expanded=/.test(attributes)) features.add('aria-expanded');
    if (/\btarget="_blank"/.test(attributes)) features.add('link to a new window');
    if (/\bdir="ltr"/.test(attributes)) features.add('dir=ltr');
    if (/\bdata-site-form=/.test(attributes)) features.add('site form');
  }
  const text = main.replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
  if (/[A-Za-z]{3,}/.test(text)) features.add('Latin text');
  if (text.split(' ').some((word) => word.length > 30)) features.add('a very long word');
  return { features, textLength: text.length };
}

// ── Choosing a few pages that speak for the rest ───────────────────────────

export interface Candidate extends PageFeatures {
  path: string;
}

export interface Sample {
  path: string;
  /** Why this address was chosen, for the report. */
  reason: string;
}

/**
 * Up to `max` addresses that between them show everything the template's
 * addresses contain. In order: the page with the most kinds of content, the
 * sparsest page (how the template looks with optional parts empty), then the
 * page that adds the most kinds not yet seen, and finally the longest text.
 */
export function chooseSamples(candidates: readonly Candidate[], max: number): Sample[] {
  if (candidates.length === 0 || max <= 0) return [];
  const chosen: Sample[] = [];
  const covered = new Set<string>();
  const take = (candidate: Candidate, reason: string) => {
    chosen.push({ path: candidate.path, reason });
    for (const feature of candidate.features) covered.add(feature);
  };
  const remaining = () => candidates.filter((candidate) => !chosen.some((sample) => sample.path === candidate.path));
  const pick = (score: (candidate: Candidate) => number) => remaining().reduce<Candidate | null>((best, candidate) => (!best || score(candidate) > score(best) ? candidate : best), null);

  take(pick((c) => c.features.size * 1e7 + c.textLength)!, 'the most kinds of content');
  if (chosen.length < max) {
    const sparsest = pick((c) => -(c.features.size * 1e7 + c.textLength));
    if (sparsest) take(sparsest, 'the sparsest: optional parts empty');
  }
  while (chosen.length < max) {
    const gain = (c: Candidate) => [...c.features].filter((feature) => !covered.has(feature)).length;
    const next = pick((c) => gain(c) * 1e7 + c.textLength);
    if (!next || gain(next) === 0) break;
    const adds = [...next.features].filter((feature) => !covered.has(feature));
    take(next, `adds ${adds.slice(0, 4).join(', ')}${adds.length > 4 ? ` and ${adds.length - 4} more` : ''}`);
  }
  if (chosen.length < max) {
    const longest = pick((c) => c.textLength);
    if (longest) take(longest, 'the longest of the others');
  }
  return chosen;
}

// ── The whole site ─────────────────────────────────────────────────────────

export type Source = 'route file' | 'inventory' | 'sitemap' | 'link' | 'extraPaths';

export interface TemplateCoverage extends PageTemplate {
  status: 'sampled' | 'empty' | 'skipped';
  /** How many addresses of this template were found. */
  found: number;
  samples: Sample[];
  skipReason?: string;
}

export interface Inventory {
  staticRoutes: string[];
  listings: Record<string, string>;
  types: Array<{ name: string; kind: string; pattern: string | null; fieldKinds: string[] }>;
  entries: Array<{ path: string; type: string }>;
  forms: string[];
}

export interface Discovery {
  baseURL: string;
  generatedAt: string;
  fullScan: boolean;
  templates: TemplateCoverage[];
  /** Addresses from `extraPaths`, scanned as they are. */
  extra: Sample[];
  /** Pages found, by where they were found. */
  sources: Partial<Record<Source, number>>;
  /** Addresses linked from the site that answered with an error. */
  broken: Array<{ path: string; status: number }>;
  /** The engine's inventory, when the server offers one. */
  inventory: Inventory | null;
}

export interface DiscoverOptions {
  baseURL: string;
  config?: AccessibilityChecks;
  templates?: PageTemplate[];
  /** At most this many pages are fetched while crawling. */
  crawlLimit?: number;
  fullScan?: boolean;
}

interface Fetched { status: number; html: string }

/**
 * Find the site's pages and choose the ones to scan. Read-only: only GET
 * requests to public addresses.
 */
export async function discoverSite(request: Pick<APIRequestContext, 'get'>, options: DiscoverOptions): Promise<Discovery> {
  const config = options.config ?? accessibilityChecks;
  const templates = options.templates ?? pageTemplates();
  const fullScan = options.fullScan ?? process.env.A11Y_FULL_SCAN === '1';
  const crawlLimit = options.crawlLimit ?? Number(process.env.A11Y_CRAWL_LIMIT ?? 250);
  const origin = options.baseURL;
  const found = new Map<string, Set<Source>>();
  const pages = new Map<string, Fetched>();
  const add = (pathname: string, source: Source) => {
    if (!found.has(pathname)) found.set(pathname, new Set());
    found.get(pathname)!.add(source);
  };

  const fetchPage = async (pathname: string): Promise<Fetched> => {
    const cached = pages.get(pathname);
    if (cached) return cached;
    let result: Fetched;
    try {
      const response = await request.get(pathname, { maxRedirects: 5, timeout: 30_000 });
      const type = response.headers()['content-type'] ?? '';
      result = { status: response.status(), html: type.includes('text/html') ? await response.text() : '' };
    } catch {
      result = { status: 0, html: '' };
    }
    pages.set(pathname, result);
    return result;
  };

  for (const template of templates) if (!template.dynamic) add(template.pattern, 'route file');

  let inventory: Inventory | null = null;
  try {
    const response = await request.get('/qa/inventory', { timeout: 15_000 });
    if (response.ok()) inventory = (await response.json()) as Inventory;
  } catch { /* not offered: a production build, or QA_FIXTURES off */ }
  for (const entry of inventory?.entries ?? []) if (isSitePage(entry.path)) add(entry.path, 'inventory');

  try {
    const response = await request.get('/sitemap.xml', { timeout: 15_000 });
    if (response.ok()) {
      for (const match of (await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)) {
        const pathname = normalisePath(match[1]!, origin);
        if (pathname) add(pathname, 'sitemap');
      }
    }
  } catch { /* no sitemap */ }

  // Crawl: start from every address known so far, follow the site's own links.
  const queue = [...found.keys()];
  if (!queue.includes('/')) queue.unshift('/');
  const queued = new Set(queue);
  const broken: Array<{ path: string; status: number }> = [];
  let fetched = 0;
  while (queue.length && fetched < crawlLimit) {
    const pathname = queue.shift()!;
    const page = await fetchPage(pathname);
    fetched += 1;
    if (page.status >= 400 || page.status === 0) {
      if ((found.get(pathname)?.has('link'))) broken.push({ path: pathname, status: page.status });
      continue;
    }
    for (const match of page.html.matchAll(/<a\b[^>]*?\bhref="([^"]*)"/gi)) {
      const target = normalisePath(match[1]!, origin);
      if (!target) continue;
      add(target, 'link');
      if (!queued.has(target)) { queued.add(target); queue.push(target); }
    }
  }

  const coverage: TemplateCoverage[] = [];
  const byTemplate = new Map<string, string[]>();
  for (const pathname of found.keys()) {
    const template = matchTemplate(pathname, templates);
    if (!template) continue;
    byTemplate.set(template.pattern, [...(byTemplate.get(template.pattern) ?? []), pathname]);
  }

  for (const template of templates) {
    const skip = config.skipTemplates.find((item) => item.pattern === template.pattern);
    const paths = byTemplate.get(template.pattern) ?? [];
    if (skip) {
      coverage.push({ ...template, status: 'skipped', found: paths.length, samples: [], skipReason: skip.reason });
      continue;
    }
    const candidates: Candidate[] = [];
    for (const pathname of paths) {
      const page = await fetchPage(pathname);
      // An address that does not answer is reported as broken (when linked), not checked.
      if (page.status !== 200) continue;
      candidates.push({ path: pathname, ...pageFeatures(page.html) });
    }
    const samples = !template.dynamic
      ? candidates.slice(0, 1).map((candidate) => ({ path: candidate.path, reason: 'the page itself' }))
      : fullScan
        ? candidates.map((candidate) => ({ path: candidate.path, reason: 'full scan' }))
        : chooseSamples(candidates, config.samplesPerTemplate);
    coverage.push({ ...template, status: samples.length ? 'sampled' : 'empty', found: candidates.length, samples });
  }
  coverage.push({ ...NOT_FOUND_TEMPLATE, status: 'sampled', found: 1, samples: [{ path: NOT_FOUND_SAMPLE, reason: 'any address the site does not have' }] });

  const sources: Partial<Record<Source, number>> = {};
  for (const set of found.values()) for (const source of set) sources[source] = (sources[source] ?? 0) + 1;
  sources.extraPaths = config.extraPaths.length;

  return {
    baseURL: origin,
    generatedAt: new Date().toISOString(),
    fullScan,
    templates: coverage,
    extra: config.extraPaths.map((item) => ({ path: item.path, reason: item.reason })),
    sources,
    broken,
    inventory,
  };
}

/** Every address to scan, once: the samples of every template, then the extra paths. */
export function samplesOf(discovery: Discovery): Array<Sample & { template: string }> {
  const out: Array<Sample & { template: string }> = [];
  for (const template of discovery.templates) for (const sample of template.samples) out.push({ ...sample, template: template.pattern });
  for (const sample of discovery.extra) out.push({ ...sample, template: 'extraPaths' });
  return out;
}
