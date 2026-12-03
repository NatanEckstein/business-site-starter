import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import type { ScanRecord, ScanRule } from '../helpers/axe';
import type { Discovery } from '../helpers/discovery';

/**
 * ONE ACCESSIBILITY REPORT FOR THE WHOLE RUN.
 *
 * Every scan attaches what it found (`a11y-scan`), and the coverage test
 * attaches what was discovered (`a11y-coverage`). At the end of the run this
 * writes, in `a11y-report/`:
 *
 *   report.md    for people: the blocking defects grouped by rule — each once,
 *                with every page and state it was found on — then the behaviour
 *                checks that failed, the accepted exceptions, coverage, what
 *                axe could not decide, and advice. In CI it is also the job
 *                summary on GitHub.
 *   report.json  the same, for tools.
 *
 * The run's pass or fail is Playwright's: this file only explains it. It
 * never says a site conforms — automated checks cannot establish that.
 */

interface Occurrence { path: string; project: string; state: string }
interface Grouped { rule: ScanRule; area: string; occurrences: Occurrence[]; targets: Map<string, string> }
interface BehaviourFailure { title: string; project: string; error: string }

const A11Y_FILES = /(^|[\\/])(a11y-(?!checks-selftest)[\w-]+|accessibility|forms)\.spec\.ts$/;
const IMPACT_ORDER = ['critical', 'serious', 'moderate', 'minor'];

export default class AccessibilityReport implements Reporter {
  private readonly outputDir: string;
  private scans = new Map<string, ScanRecord[]>();
  private coverage: Discovery | null = null;
  private failures = new Map<string, BehaviourFailure>();
  private manual = new Map<string, Set<string>>();

  constructor(options: { outputDir?: string } = {}) {
    this.outputDir = options.outputDir ?? 'a11y-report';
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    // The last attempt is the one that counts: a retry replaces what the first attempt found.
    const scans = result.attachments
      .filter((attachment) => attachment.name === 'a11y-scan' && attachment.body)
      .map((attachment) => JSON.parse(attachment.body!.toString()) as ScanRecord);
    this.scans.set(test.id, scans);
    const coverage = result.attachments.find((attachment) => attachment.name === 'a11y-coverage' && attachment.body);
    if (coverage) this.coverage = JSON.parse(coverage.body!.toString()) as Discovery;

    if (!A11Y_FILES.test(test.location.file)) return;
    const project = test.parent.project()?.name ?? '';
    const title = test.titlePath().slice(3).join(' › ');
    if (result.status === 'failed' || result.status === 'timedOut') {
      const error = (result.errors[0]?.message ?? result.status).replace(/\u001b\[[0-9;]*m/g, '');
      this.failures.set(test.id, { title, project, error: error.split('\n').filter((line) => line.trim()).slice(0, 6).join('\n') });
    } else {
      this.failures.delete(test.id);
    }
    for (const annotation of [...test.annotations, ...(result.annotations ?? [])]) {
      if (annotation.type !== 'needs manual review' || !annotation.description) continue;
      const key = `${project}`;
      if (!this.manual.has(key)) this.manual.set(key, new Set());
      this.manual.get(key)!.add(annotation.description);
    }
  }

  onEnd(result: FullResult): void {
    const scans = [...this.scans.values()].flat();
    if (!scans.length && !this.coverage && !this.failures.size) return;

    const group = (pick: (scan: ScanRecord) => ScanRule[]) => {
      const groups = new Map<string, Grouped>();
      for (const scan of scans) {
        for (const rule of pick(scan)) {
          const key = `${scan.area}:${rule.id}`;
          const entry: Grouped = groups.get(key) ?? { rule, area: scan.area, occurrences: [], targets: new Map<string, string>() };
          entry.occurrences.push({ path: scan.path, project: scan.project, state: scan.state });
          for (const node of rule.nodes) if (!entry.targets.has(node.target)) entry.targets.set(node.target, node.summary);
          groups.set(key, entry);
        }
      }
      return [...groups.values()].sort((a, b) => IMPACT_ORDER.indexOf(a.rule.impact ?? 'minor') - IMPACT_ORDER.indexOf(b.rule.impact ?? 'minor') || a.rule.id.localeCompare(b.rule.id));
    };

    const failing = group((scan) => scan.failing);
    const accepted = group((scan) => scan.accepted);
    const review = group((scan) => scan.review);
    const advice = group((scan) => scan.advice);
    const behaviour = [...this.failures.values()];
    const blocking = failing.length + behaviour.length;
    const byArea = (area: string) => scans.filter((scan) => scan.area === area);

    const summary = {
      generatedAt: new Date().toISOString(),
      run: result.status,
      blocking,
      scans: { site: byArea('site').length, admin: byArea('admin').length },
      pages: [...new Set(scans.map((scan) => scan.path))].length,
      failing: failing.map(serialise),
      behaviour,
      accepted: accepted.map(serialise),
      review: review.map(serialise),
      advice: advice.map(serialise),
      coverage: this.coverage,
      manual: Object.fromEntries([...this.manual].map(([key, set]) => [key, [...set]])),
    };

    const markdown = render(summary, { failing, accepted, review, advice });
    mkdirSync(this.outputDir, { recursive: true });
    writeFileSync(path.join(this.outputDir, 'report.json'), JSON.stringify(summary, null, 2));
    writeFileSync(path.join(this.outputDir, 'report.md'), markdown);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const limit = 900_000;
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown.length > limit ? `${markdown.slice(0, limit)}\n\n…הדוח המלא בקובץ a11y-report/report.md שבתוצרי הריצה.\n` : markdown);
    }
    console.info(`\nדוח נגישות: ${path.join(this.outputDir, 'report.md')} – ${blocking ? `${blocking} ממצאים חוסמים` : 'אין ממצאים חוסמים'} בעמודים שנבדקו, ${review.length} כללים לבדיקה ידנית.`);
  }

  printsToStdio(): boolean {
    return false;
  }
}

function serialise(group: Grouped) {
  return {
    area: group.area,
    id: group.rule.id,
    impact: group.rule.impact,
    help: group.rule.help,
    helpUrl: group.rule.helpUrl,
    criteria: group.rule.criteria,
    accepted: group.rule.accepted,
    occurrences: group.occurrences,
    elements: [...group.targets].map(([target, summary]) => ({ target, summary })),
  };
}

const AREA = { site: 'אתר', admin: 'ניהול' } as Record<string, string>;
const code = (value: string) => `\`${value.replace(/`/g, "'").replace(/\|/g, '\\|')}\``;
const cell = (value: string) => value.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function where(occurrences: Occurrence[], max = 8): string {
  const byPath = new Map<string, Set<string>>();
  for (const occurrence of occurrences) {
    const label = `${occurrence.project}${occurrence.state !== 'as designed' ? `, ${occurrence.state}` : ''}`;
    byPath.set(occurrence.path, (byPath.get(occurrence.path) ?? new Set()).add(label));
  }
  const items = [...byPath].map(([page, labels]) => `${code(page)} (${[...labels].join('; ')})`);
  return items.slice(0, max).join(', ') + (items.length > max ? ` ועוד ${items.length - max}` : '');
}

function ruleBlock(group: Grouped): string[] {
  const criteria = group.rule.criteria.length ? ` – WCAG ${group.rule.criteria.join(', ')}` : ' – best practice';
  const lines = [
    `### ${code(group.rule.id)} · ${group.rule.impact ?? 'n/a'}${criteria} · ${AREA[group.area] ?? group.area}`,
    '',
    `${group.rule.help} – [הסבר ודרכי תיקון](${group.rule.helpUrl})`,
    '',
    `- **איפה:** ${where(group.occurrences)}`,
  ];
  const targets = [...group.targets].slice(0, 6);
  for (const [target, summary] of targets) lines.push(`- ${code(target)}${summary ? ` – ${summary}` : ''}`);
  if (group.targets.size > targets.length) lines.push(`- …ועוד ${group.targets.size - targets.length} רכיבים`);
  lines.push('');
  return lines;
}

function render(
  summary: { blocking: number; scans: { site: number; admin: number }; pages: number; behaviour: BehaviourFailure[]; coverage: Discovery | null; manual: Record<string, string[]>; run: string },
  groups: { failing: Grouped[]; accepted: Grouped[]; review: Grouped[]; advice: Grouped[] },
): string {
  const out: string[] = [];
  out.push('# דוח נגישות אוטומטי', '');
  out.push('> **מה הדוח הזה אומר ומה לא.** הבדיקות האוטומטיות (axe-core לפי WCAG 2.0–2.2 ברמות A ו-AA, ובדיקות מקלדת, טפסים, תפריטים וגלישה) מאתרות רק חלק מבעיות הנגישות. מעבר שלהן **אינו** הוכחה שהאתר עומד ב-WCAG 2.2 AA או בת״י 5568. מה שנשאר לבדיקה ידנית מפורט ב-`docs/ACCESSIBILITY-TESTING.md`, וחבילת הבדיקה הידנית נוצרת ב-`npm run a11y:review`.', '');
  out.push(summary.blocking
    ? `**תוצאה: ✗ ${summary.blocking} ממצאים חוסמים** – הבנייה נכשלת עד שיתוקנו (או יתועדו כחריג מאושר עם סיבה ותאריך).`
    : '**תוצאה: ✓ לא נמצאו ממצאים חוסמים בעמודים ובמצבים שנבדקו.**', '');

  out.push('| | אתר | ניהול |', '| --- | --- | --- |');
  const count = (list: Grouped[], area: string) => String(list.filter((group) => group.area === area).length);
  out.push(`| סריקות axe | ${summary.scans.site} | ${summary.scans.admin} |`);
  out.push(`| כללים שנכשלו (חוסם) | ${count(groups.failing, 'site')} | ${count(groups.failing, 'admin')} |`);
  out.push(`| חריגים מאושרים | ${count(groups.accepted, 'site')} | ${count(groups.accepted, 'admin')} |`);
  out.push(`| כללים לבדיקה ידנית | ${count(groups.review, 'site')} | ${count(groups.review, 'admin')} |`);
  out.push(`| המלצות (לא חוסם) | ${count(groups.advice, 'site')} | ${count(groups.advice, 'admin')} |`);
  out.push(`| בדיקות התנהגות שנכשלו | ${summary.behaviour.length} | |`, '');
  out.push(`עמודים שונים שנסרקו: ${summary.pages}. באתר נכשל כל ממצא WCAG A/AA וכללי best practice שנאכפים (מבנה כותרות ואזורים); בממשק הניהול נכשל כל ממצא WCAG A/AA, ושאר הכללים הם המלצה.`, '');

  if (groups.failing.length) {
    out.push('## ממצאים חוסמים', '');
    for (const group of groups.failing) out.push(...ruleBlock(group));
  }
  if (summary.behaviour.length) {
    out.push('## בדיקות התנהגות שנכשלו', '', 'מקלדת, פוקוס, טפסים, תפריטים ודיאלוגים, גלישה ב-320px ובטקסט מוגדל.', '');
    for (const failure of summary.behaviour) {
      out.push(`- **[${failure.project}] ${failure.title}**`, '', '  ```', ...failure.error.split('\n').map((line) => `  ${line}`), '  ```', '');
    }
  }
  if (groups.accepted.length) {
    out.push('## חריגים מאושרים', '', 'לא מכשילים את הבנייה. מוגדרים ב-`src/site/accessibility-checks.ts`, וכל אחד חוזר להיכשל אחרי תאריך הבדיקה החוזרת.', '');
    out.push('| כלל | איפה | סיבה | בדיקה חוזרת עד |', '| --- | --- | --- | --- |');
    for (const group of groups.accepted) out.push(`| ${code(group.rule.id)} | ${where(group.occurrences, 4)} | ${cell(group.rule.accepted?.reason ?? '')} | ${group.rule.accepted?.reviewBy ?? ''} |`);
    out.push('');
  }

  const coverage = summary.coverage;
  if (coverage) {
    out.push('## כיסוי', '');
    const sources = Object.entries(coverage.sources).map(([source, n]) => `${source}: ${n}`).join(' · ');
    out.push(`נמצא אוטומטית (${sources}).${coverage.fullScan ? ' **סריקה מלאה** של כל הכתובות.' : ' מכל תבנית דינמית נבחרו כמה דוגמאות שמכסות את מגוון התוכן שלה; `A11Y_FULL_SCAN=1` סורק את כולן.'}`, '');
    out.push('| תבנית | קובץ | נמצאו | נבדקו | למה נבחרו |', '| --- | --- | --- | --- | --- |');
    for (const template of coverage.templates) {
      const status = template.status === 'skipped' ? `דולג: ${template.skipReason}` : template.status === 'empty' ? '**לא נבדקה – אין תוכן שמשתמש בה**' : template.samples.map((sample) => `${code(sample.path)} (${sample.reason})`).join('<br>');
      out.push(`| ${code(template.pattern)} | ${code(template.file)} | ${template.found} | ${template.samples.length} | ${cell(status)} |`);
    }
    for (const extra of coverage.extra) out.push(`| extraPaths | | 1 | 1 | ${code(extra.path)} (${cell(extra.reason)}) |`);
    out.push('');
    if (coverage.broken.length) out.push(`**קישורים שבורים באתר:** ${coverage.broken.map((item) => `${code(item.path)} (${item.status})`).join(', ')}`, '');
  }

  if (groups.review.length) {
    out.push('## לבדיקה ידנית: axe לא הכריע', '', 'לא מכשיל: הכלי לא יכול להחליט (למשל טקסט מעל תמונה או רקע שקוף). כל אחד צריך מבט של אדם.', '');
    for (const group of groups.review) out.push(`- ${code(group.rule.id)} (${AREA[group.area] ?? group.area}) – ${group.rule.help}. ${where(group.occurrences, 5)}`);
    out.push('');
  }
  // axe's own undecided rules and advice are grouped above; these are the other checks' notes.
  const notes = [...new Set(Object.values(summary.manual).flat())].filter((note) => !/: [?i] [a-z0-9-]+: /.test(note));
  if (notes.length) {
    out.push('## הערות מהבדיקות', '');
    for (const note of notes.slice(0, 40)) out.push(`- ${note}`);
    if (notes.length > 40) out.push(`- …ועוד ${notes.length - 40}`);
    out.push('');
  }
  if (groups.advice.length) {
    out.push('## המלצות (לא חוסם)', '');
    for (const group of groups.advice) out.push(`- ${code(group.rule.id)} (${AREA[group.area] ?? group.area}) – ${group.rule.help}. ${where(group.occurrences, 4)}`);
    out.push('');
  }

  out.push('## מה הבדיקה האוטומטית לא בודקת', '');
  out.push('- האם הטקסט החלופי של תמונה מתאר אותה נכון, והאם כותרות וקישורים מובנים מחוץ להקשר.');
  out.push('- סדר הקריאה וההכרזות בקורא מסך אמיתי (NVDA, VoiceOver, TalkBack).');
  out.push('- כתוביות ותמלול לווידאו ולשמע, ונגישות מסמכים (PDF).');
  out.push('- ניגודיות של טקסט מעל תמונות ושיפועים, ותנועה שמסיחה את הדעת.');
  out.push('- הגדלת דפדפן ל-200% ו-400%, כיוון מסך, ושימוש עם מקלדת בלבד לאורך מסע שלם.');
  out.push('', 'הרשימה המלאה ואיך מתעדים: `docs/ACCESSIBILITY-TESTING.md`.', '');
  return out.join('\n');
}
