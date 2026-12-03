/**
 * WHAT THE AUTOMATED ACCESSIBILITY CHECKS NEED TO KNOW ABOUT THIS SITE —
 * AND ONLY WHAT THEY CANNOT FIND OUT BY THEMSELVES.
 *
 * The browser suite discovers the site on its own: every page file under
 * `src/app/(site)` is a template to check, and the addresses that use each
 * template come from the site's links, the sitemap and (in test environments)
 * the engine's inventory of published entries. A new page or content type is
 * covered without touching this file. See docs/ACCESSIBILITY-TESTING.md.
 *
 * Read by `tests/e2e/a11y-*.spec.ts`, `npm run a11y:review` and
 * `npm run site:check` (which validates it). The site itself never imports it.
 *
 * Plain data, no imports: every entry carries its reason, because a check
 * that is narrowed without one is a check nobody can trust.
 */

export interface ExtraPath {
  /** An address on this site, e.g. '/thank-you' or '/blog?page=2'. */
  path: string;
  /** Why discovery cannot find it (no link points there, it needs a query…). */
  reason: string;
}

export interface SkippedTemplate {
  /** A template as discovery names it, e.g. '/portfolio/[slug]'. */
  pattern: string;
  /** Why it cannot be checked automatically, and how it is checked instead. */
  reason: string;
}

export interface AcceptedException {
  /** The axe-core rule id, e.g. 'color-contrast'. */
  rule: string;
  /** Limit to these addresses or templates ('/blog/[slug]'). Omit for everywhere. */
  paths?: string[];
  /** Limit to elements inside this CSS selector. Omit for every element. */
  selector?: string;
  /** What is wrong, why it cannot be fixed now, and what the visitor can do instead. */
  reason: string;
  /**
   * YYYY-MM-DD. After this date the exception stops applying — the check fails
   * again — and `npm run site:check` reports it, so it is looked at again
   * rather than forgotten.
   */
  reviewBy: string;
}

export interface AccessibilityChecks {
  /**
   * How many addresses of each dynamic template (a blog post, a service…) are
   * scanned. They are chosen to cover the template's variety, not at random:
   * the page with the most kinds of content, the sparsest one, then any that
   * adds an element the others lack. `A11Y_FULL_SCAN=1` scans every address.
   */
  samplesPerTemplate: number;
  /** Addresses discovery cannot reach. */
  extraPaths: ExtraPath[];
  /** Templates that must not be scanned automatically. */
  skipTemplates: SkippedTemplate[];
  /**
   * Known, accepted violations. They do not fail the build but are listed in
   * every report with their reason. Empty is the goal; the statement's
   * "known limitations" should say the same thing in words.
   */
  exceptions: AcceptedException[];
}

export const accessibilityChecks: AccessibilityChecks = {
  samplesPerTemplate: 3,
  extraPaths: [],
  skipTemplates: [],
  exceptions: [],
};
