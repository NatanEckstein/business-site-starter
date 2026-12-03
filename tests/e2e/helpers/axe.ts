import AxeBuilder from '@axe-core/playwright';
import type { Page, TestInfo } from '@playwright/test';
import { accessibilityChecks, type AcceptedException } from '../../../src/site/accessibility-checks';
import { matchTemplate } from './discovery';

/**
 * HOW AN AUTOMATED ACCESSIBILITY RESULT IS READ HERE.
 *
 * axe-core sorts what it finds into three piles, and each is treated
 * differently on purpose:
 *
 *   violations   A rule failed on an element it could evaluate. With a WCAG
 *                2.0/2.1/2.2 A or AA tag — or, on the public site, one of the
 *                best-practice rules listed below — that is a defect: the test
 *                fails, and the message names the rule, the impact, the
 *                element and the fix. Any other violation is advice: it is in
 *                the report, it does not fail.
 *   incomplete   axe could not decide — text over an image or a gradient, a
 *                colour behind a translucent layer. Never a failure (a tool
 *                limit is not a site defect) and never silent: each one is in
 *                the report as "needs manual review".
 *   passes       Counted in the report only.
 *
 * Nothing is excluded from a scan. A rule that ever has to be switched off
 * everywhere goes in KNOWN_LIMITATIONS with the reason; a violation the site
 * accepts for now goes in `exceptions` in `src/site/accessibility-checks.ts`,
 * with a reason and a review date, and is listed in every report.
 *
 * Every scan is attached to the test as `a11y-scan` (JSON). The accessibility
 * reporter (`tests/e2e/reporters/accessibility-report.ts`) turns them into
 * one report for the whole run.
 */

export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

/**
 * Best-practice rules held to the same standard as WCAG ones on the public
 * site: heading order, one main heading, landmarks, empty headings and table
 * headers. Each is cheap to satisfy and each, missed, makes a screen reader's
 * page outline wrong.
 */
export const ENFORCED_BEST_PRACTICES = [
  'heading-order', 'page-has-heading-one', 'empty-heading', 'empty-table-header', 'landmark-one-main',
  'landmark-unique', 'landmark-no-duplicate-banner', 'landmark-no-duplicate-contentinfo', 'landmark-no-duplicate-main',
  'landmark-banner-is-top-level', 'landmark-contentinfo-is-top-level', 'landmark-main-is-top-level',
  'aria-dialog-name', 'skip-link', 'image-redundant-alt', 'label-title-only', 'presentation-role-conflict',
];

/** Rules switched off for a reason that is the tool's, not the site's. Empty is the goal. */
export const KNOWN_LIMITATIONS: Record<string, string> = {};

/**
 * Where a page is, and so how strictly it is held:
 *   site   the public site — WCAG A/AA and the enforced best practices fail;
 *   admin  the owner's admin — WCAG A/AA fail, best practices are advice.
 */
export type Area = 'site' | 'admin';

export interface ScanNode {
  target: string;
  html: string;
  summary: string;
}

export interface ScanRule {
  id: string;
  impact: string | null;
  help: string;
  helpUrl: string;
  /** WCAG success criteria, e.g. ['1.4.3']. Empty for a best practice. */
  criteria: string[];
  nodes: ScanNode[];
  /** For an accepted exception: why, and until when. */
  accepted?: { reason: string; reviewBy: string };
}

/** One scan, as the reporter reads it. */
export interface ScanRecord {
  kind: 'a11y-scan';
  label: string;
  url: string;
  path: string;
  area: Area;
  state: string;
  project: string;
  failing: ScanRule[];
  accepted: ScanRule[];
  advice: ScanRule[];
  review: ScanRule[];
  passes: number;
}

export interface AuditResult {
  /** One readable block per failing rule. Empty when the page passes. */
  violations: string[];
  /** Rules axe could not decide, for a person to check. */
  review: string[];
  record: ScanRecord;
}

export interface AuditOptions {
  area?: Area;
  /** The state the page is in: 'as designed', 'every adjustment on', 'menu open'… */
  state?: string;
  /** Attach the result for the report. Off only for the suite's own self-test. */
  attach?: boolean;
  /** The accepted exceptions to apply. Defaults to `src/site/accessibility-checks.ts`. */
  exceptions?: readonly AcceptedException[];
}

/** Wait until the page has stopped changing: network, fonts and running animations. */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
}

/** 'wcag143' → '1.4.3'. */
export function criteriaOf(tags: readonly string[]): string[] {
  return tags.flatMap((tag) => {
    const match = /^wcag(\d)(\d)(\d+)$/.exec(tag);
    return match ? [`${match[1]}.${match[2]}.${match[3]}`] : [];
  });
}

const today = () => new Date().toISOString().slice(0, 10);

/** Exceptions in force today for this address. Expired ones no longer apply. */
export function exceptionsFor(pathname: string, exceptions: readonly AcceptedException[] = accessibilityChecks.exceptions): AcceptedException[] {
  return exceptions.filter((exception) => exception.reviewBy >= today()
    && (!exception.paths?.length || exception.paths.some((p) => p === pathname || matchTemplate(pathname, [{ pattern: p }]) !== null)));
}

type AxeRule = Awaited<ReturnType<AxeBuilder['analyze']>>['violations'][number];

function toRule(rule: AxeRule, nodes = rule.nodes): ScanRule {
  return {
    id: rule.id,
    impact: rule.impact ?? null,
    help: rule.help,
    helpUrl: rule.helpUrl,
    criteria: criteriaOf(rule.tags),
    nodes: nodes.map((node) => ({
      target: node.target.map((part) => (Array.isArray(part) ? part.join(' >>> ') : String(part))).join(' → '),
      html: node.html.length > 240 ? `${node.html.slice(0, 240)}…` : node.html,
      summary: (node.failureSummary ?? '').split('\n').slice(1).join(' ').trim(),
    })),
  };
}

/**
 * Scan the page as it is now, attach the result to the test, and return what
 * fails. `label` says which page and which state, so a failure reads on its own.
 */
export async function audit(page: Page, testInfo: TestInfo, label: string, options: AuditOptions = {}): Promise<AuditResult> {
  const area = options.area ?? 'site';
  const results = await new AxeBuilder({ page })
    .withTags([...WCAG_TAGS, 'best-practice'])
    .disableRules(Object.keys(KNOWN_LIMITATIONS))
    .analyze();

  const url = page.url();
  const pathname = new URL(url).pathname;
  const counts = (rule: { tags: string[]; id: string }) =>
    rule.tags.some((tag) => WCAG_TAGS.includes(tag)) || (area === 'site' && ENFORCED_BEST_PRACTICES.includes(rule.id));

  const failing: ScanRule[] = [];
  const accepted: ScanRule[] = [];
  const exceptions = exceptionsFor(pathname, options.exceptions);
  for (const rule of results.violations.filter(counts)) {
    const applicable = exceptions.filter((exception) => exception.rule === rule.id);
    if (!applicable.length) { failing.push(toRule(rule)); continue; }
    // Which nodes an exception covers is decided in the page: inside its selector, or anywhere.
    const covered = await page.evaluate(([targets, selectors]) => targets.map((target) => {
      let element: Element | null = null;
      try { element = typeof target === 'string' ? document.querySelector(target) : null; } catch { /* a selector axe built for a frame */ }
      return selectors.findIndex((selector) => {
        if (!selector) return true;
        try { return Boolean(element?.closest(selector)); } catch { return false; }
      });
    }), [rule.nodes.map((node) => node.target[0] as string), applicable.map((exception) => exception.selector ?? '')] as const);
    const open = rule.nodes.filter((_, i) => covered[i] === -1);
    const byException = new Map<number, typeof rule.nodes>();
    rule.nodes.forEach((node, i) => { if (covered[i]! >= 0) byException.set(covered[i]!, [...(byException.get(covered[i]!) ?? []), node]); });
    if (open.length) failing.push(toRule(rule, open));
    for (const [index, nodes] of byException) {
      const exception = applicable[index]!;
      accepted.push({ ...toRule(rule, nodes), accepted: { reason: exception.reason, reviewBy: exception.reviewBy } });
    }
  }

  const record: ScanRecord = {
    kind: 'a11y-scan',
    label,
    url,
    path: pathname + new URL(url).search,
    area,
    state: options.state ?? 'as designed',
    project: testInfo.project.name,
    failing,
    accepted,
    advice: results.violations.filter((rule) => !counts(rule)).map((rule) => toRule(rule)),
    review: results.incomplete.map((rule) => toRule(rule)),
    passes: results.passes.length,
  };
  if (options.attach !== false) await testInfo.attach('a11y-scan', { body: JSON.stringify(record), contentType: 'application/json' });

  const violations = failing.map((rule) => [
    `✗ ${rule.id} (${rule.impact ?? 'n/a'}${rule.criteria.length ? `, WCAG ${rule.criteria.join(', ')}` : ''}): ${rule.help}`,
    `  ${rule.helpUrl}`,
    ...rule.nodes.slice(0, 5).map((node) => `  → ${node.target}\n    ${node.summary}`),
    ...(rule.nodes.length > 5 ? [`  … and ${rule.nodes.length - 5} more`] : []),
  ].join('\n'));
  const review = record.review.map((rule) => `? ${rule.id}: ${rule.help} — ${rule.nodes.slice(0, 3).map((node) => node.target).join(', ')}`);
  for (const line of [...review, ...record.advice.map((rule) => `i ${rule.id}: ${rule.help} — ${rule.nodes.slice(0, 3).map((node) => node.target).join(', ')}`)]) {
    testInfo.annotations.push({ type: 'needs manual review', description: `${label}: ${line}` });
  }
  return { violations, review, record };
}

/** The failure message: every violation, with where it was found. */
export function report(label: string, violations: string[]): string {
  return `${violations.length} accessibility violation(s) on ${label}:\n\n${violations.join('\n\n')}`;
}
