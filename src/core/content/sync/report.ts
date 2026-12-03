import type { ItemResult, RunResult } from './apply';
import type { Decision, Plan, PlanItem, PublishPolicy } from './plan';

/**
 * THE REPORT, in words: what was (or would be) added, updated, published,
 * removed, left alone, left protected — and what went past a protection.
 * One structure, printed as text for a terminal and as Markdown for the
 * GitHub Actions summary; `toJson` is the machine-readable copy.
 */

export interface Section {
  title: string;
  lines: string[];
  /** Shown first and loud: something needs attention. */
  alert?: boolean;
}

export interface Report {
  heading: string;
  facts: string[];
  sections: Section[];
  footer: string[];
}

export interface CheckReport {
  plan: Plan;
  policy: { policy: PublishPolicy; reason: string };
  /** What `update` and `replace` would do, without force. */
  update: Decision[];
  replace: Decision[];
}

const ENVIRONMENT_LABEL: Record<string, string> = { development: 'פיתוח (development)', preview: 'Preview', production: 'Production' };

function line(item: { key: string; label: string }, detail?: string): string {
  const label = item.label && item.label !== item.key ? ` · ${item.label}` : '';
  return `${item.key}${label}${detail ? ` – ${detail}` : ''}`;
}

function scopeText(scope: string[]): string {
  const cleaned = scope.flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean);
  return cleaned.length ? cleaned.join(', ') : 'כל התוכן שבקוד';
}

/** What to do about files that wait, in both reports. */
const WAITING_HINT = 'קבצים שממתינים לאחסון: הגדירו בסביבה הזו את ערכי S3_* (docs/DEPLOY.md, שלב 2) והריצו update – הקבצים יועלו והשדות שמחכים להם יתמלאו.';

const MEDIA_OUTCOME: Partial<Record<RunResult['media'][number]['outcome'], string>> = {
  uploaded: 'הועלה',
  reused: 'קיים בספרייה',
  waiting: 'ממתין לאחסון קבצים (S3_*) – לא הועלה עדיין, והשדות שמשתמשים בו מחכים לו',
};

function push(sections: Section[], title: string, lines: string[], alert = false): void {
  if (lines.length) sections.push({ title: `${title} (${lines.length})`, lines, alert });
}

function itemWarnings(item: PlanItem): string[] {
  return item.warnings.map((warning) => `${item.key}: ${warning}`);
}

export function checkReport(check: CheckReport): Report {
  const { plan } = check;
  const sections: Section[] = [];
  const byKey = (decisions: Decision[]) => new Map(decisions.map((d) => [d.item.key, d]));
  const update = byKey(check.update);
  const replace = byKey(check.replace);
  const declared = plan.items.filter((i) => i.declared);
  const extras = plan.items.filter((i) => !i.declared);
  const of = (outcome: string, from: Map<string, Decision>, items: PlanItem[]) =>
    items.map((item) => from.get(item.key)).filter((d): d is Decision => d?.outcome === outcome);

  push(sections, 'בעיות – לא ייכתבו עד שיתוקנו', [...plan.problems, ...of('invalid', update, declared).map((d) => line(d.item, d.reason))], true);
  push(sections, 'ייווצרו (add, update, replace)', of('create', update, declared).map((d) => line(d.item, d.reason)));
  push(sections, 'ייווצרו מחדש – הוסרו קודם מהקוד', of('recreate', update, declared).map((d) => line(d.item, d.reason)));
  push(sections, 'יעודכנו (update, replace)', of('update', update, declared).map((d) => line(d.item, d.reason)));
  push(sections, 'יפורסמו (update, replace)', of('publish', update, declared).map((d) => line(d.item, d.reason)));
  push(sections, 'מוגנים – לא ישתנו בלי force', of('protected', update, declared).map((d) => line(d.item, d.reason)), true);
  push(sections, 'נמחקו בממשק הניהול – לא ייווצרו מחדש בלי force', of('deleted-in-admin', update, declared).map((d) => line(d.item, d.reason)), true);
  push(sections, 'יחכו לפרסום (מצב טיוטה)', of('deferred', update, declared).map((d) => line(d.item, d.reason)));
  push(sections, 'יוסרו ב-replace – לא מופיעים בקוד', of('remove', replace, extras).map((d) => line(d.item, d.reason)));
  push(sections, 'לא יוסרו ב-replace – פריטים שנשארים מקשרים אליהם (רק force)', of('in-use', replace, extras).map((d) => line(d.item, d.reason)), true);
  push(sections, 'לא מופיעים בקוד ומוגנים – יוסרו רק ב-replace עם force', of('protected', replace, extras).map((d) => line(d.item, d.reason)), true);
  push(sections, 'לא יוסרו במצב טיוטה', of('deferred', replace, extras).map((d) => line(d.item, d.reason)));
  push(sections, 'קבצים שיועלו לספריית המדיה', plan.media.filter((m) => !m.existingId && !m.problem && !m.waiting).map((m) => `${m.file} → תיקייה "${m.options.folder}"`));
  push(sections, 'קבצים עם בעיה', plan.media.filter((m) => m.problem).map((m) => m.problem!), true);
  push(sections, 'קבצים שממתינים לאחסון – לא יועלו עכשיו, והשדות שמשתמשים בהם יחכו להם', plan.media.filter((m) => m.waiting).map((m) => m.waiting!), true);
  push(sections, 'לתשומת לב', [...plan.notes, ...plan.items.flatMap(itemWarnings)]);
  const same = of('unchanged', update, declared).length;
  if (same) sections.push({ title: `זהים לקוד (${same})`, lines: [] });

  const facts = [
    `סביבה: ${ENVIRONMENT_LABEL[plan.environment] ?? plan.environment}`,
    `טווח: ${scopeText(plan.scope)}`,
    `פרסום: ${check.policy.policy === 'publish' ? 'פרסום מיידי' : 'טיוטה'} – ${check.policy.reason}`,
    `מזהה התכנית: ${plan.id}`,
  ];
  if (plan.lock) facts.push(`⚠ ריצה אחרת פעילה עכשיו (${plan.lock.runId}); כתיבה תמתין לסיומה`);
  const forcedWould = [...of('protected', update, declared), ...of('deleted-in-admin', update, declared), ...of('protected', replace, extras), ...of('in-use', replace, extras)];
  const footer = [
    'add מוסיף רק את מה שחסר · update מוסיף ומעדכן את מה שאינו מוגן · replace גם מסיר את מה שהוסר מהקוד.',
    ...(plan.media.some((m) => m.waiting) ? [WAITING_HINT] : []),
    forcedWould.length
      ? `כדי לעקוף את ההגנה על ${forcedWould.length} הפריטים המוגנים שלמעלה, הוסיפו force עם מזהה התכנית: --force --plan ${plan.id}`
      : `להחלה בדיוק על המצב שנבדק: --plan ${plan.id}`,
  ];
  return { heading: 'בדיקה מקדימה – לא נכתב דבר', facts, sections, footer };
}

const OUTCOME_SECTIONS: Array<{ outcome: ItemResult['outcome']; title: string; alert?: boolean }> = [
  { outcome: 'failed', title: 'שגיאות – לא נכתבו', alert: true },
  { outcome: 'conflict', title: 'התנגשויות – נערכו בין הבדיקה לכתיבה, לא נדרסו', alert: true },
  { outcome: 'invalid', title: 'בעיות בהצהרה – לא נכתבו', alert: true },
  { outcome: 'created', title: 'נוספו' },
  { outcome: 'recreated', title: 'נוצרו מחדש' },
  { outcome: 'updated', title: 'עודכנו' },
  { outcome: 'published', title: 'פורסמו' },
  { outcome: 'removed', title: 'הוסרו' },
  { outcome: 'restored', title: 'שוחזרו' },
  { outcome: 'unpublished', title: 'הוסרו מהאתר' },
  { outcome: 'protected', title: 'נותרו מוגנים – לא שונו', alert: true },
  { outcome: 'deleted-in-admin', title: 'נמחקו בממשק הניהול – לא נוצרו מחדש', alert: true },
  { outcome: 'in-use', title: 'לא הוסרו – פריטים אחרים מקשרים אליהם', alert: true },
  { outcome: 'deferred', title: 'ממתינים – לא שונו במצב טיוטה' },
  { outcome: 'exists', title: 'קיימים – add אינו מעדכן' },
  { outcome: 'not-in-code', title: 'לא מופיעים בקוד – נשארו (מוסרים רק ב-replace)' },
];

export function runReport(result: RunResult): Report {
  const sections: Section[] = [];
  const forced = result.items.filter((item) => item.forced && ['created', 'recreated', 'updated', 'published', 'removed', 'restored', 'unpublished'].includes(item.outcome));
  push(sections, 'בוצעו בעקיפת ההגנה (force)', forced.map((item) => line(item, `${item.outcome}: ${item.reason}`)), true);
  for (const { outcome, title, alert } of OUTCOME_SECTIONS) {
    const items = result.items.filter((item) => item.outcome === outcome);
    push(sections, title, items.map((item) => line(item, [
      item.forced ? 'force' : '',
      item.published && outcome !== 'published' ? 'פורסם' : '',
      item.reason,
    ].filter(Boolean).join(' · '))), alert);
  }
  push(sections, 'קבצים', result.media.map((m) => `${m.file}: ${MEDIA_OUTCOME[m.outcome] ?? `נכשל – ${m.reason}`}`), result.media.some((m) => m.outcome === 'failed' || m.outcome === 'waiting'));
  push(sections, 'לתשומת לב', [...result.notes, ...result.items.flatMap((item) => item.warnings.map((w) => `${item.key}: ${w}`))]);
  const unchanged = result.items.filter((item) => item.outcome === 'unchanged').length;
  if (unchanged) sections.push({ title: `דולגו – זהים לקוד (${unchanged})`, lines: [] });

  const facts = [
    `סביבה: ${ENVIRONMENT_LABEL[result.environment] ?? result.environment}`,
    result.mode === 'undo' ? `ביטול הריצה: ${result.undoOf}` : `מצב: ${result.mode}${result.force ? ' + force' : ''} · טווח: ${scopeText(result.scope)}`,
    result.mode === 'undo' ? '' : `פרסום: ${result.policy === 'publish' ? 'פרסום מיידי' : 'טיוטה'}${result.policyReason ? ` – ${result.policyReason}` : ''}`,
    `מזהה התכנית: ${result.planId}`,
    result.runId ? `מזהה הריצה: ${result.runId}` : 'לא נכתב דבר',
  ].filter(Boolean);
  const footer: string[] = [];
  if (result.media.some((m) => m.outcome === 'waiting')) footer.push(WAITING_HINT);
  if (result.runId && result.mode !== 'undo') footer.push(`לביטול הריצה הזו: npm run content -- undo ${result.runId} (או ב-workflow: action=undo, id=${result.runId})`);
  if (result.status !== 'ok') footer.push('הריצה לא הושלמה במלואה: ראו שגיאות והתנגשויות למעלה. הרצה חוזרת בטוחה – היא ממשיכה ממה שכבר נכתב.');
  const heading = result.mode === 'undo' ? 'ביטול ריצה' : `טעינת תוכן מהקוד – ${result.status === 'ok' ? 'הושלמה' : result.status === 'partial' ? 'הושלמה חלקית' : 'נכשלה'}`;
  return { heading, facts, sections, footer };
}

export function toText(report: Report): string {
  const out = [report.heading, ...report.facts.map((fact) => `  ${fact}`), ''];
  const ordered = [...report.sections.filter((s) => s.alert), ...report.sections.filter((s) => !s.alert)];
  for (const section of ordered) {
    out.push(section.alert ? `! ${section.title}` : section.title);
    for (const entry of section.lines) out.push(`    ${entry}`);
    out.push('');
  }
  out.push(...report.footer);
  return out.join('\n').trimEnd();
}

function escapeMarkdown(text: string): string {
  return text.replace(/[<>]/g, (c) => (c === '<' ? '&lt;' : '&gt;')).replace(/([\\`*_[\]|])/g, '\\$1');
}

export function toMarkdown(report: Report): string {
  const out = [`## ${escapeMarkdown(report.heading)}`, '', ...report.facts.map((fact) => `- ${escapeMarkdown(fact)}`), ''];
  const ordered = [...report.sections.filter((s) => s.alert), ...report.sections.filter((s) => !s.alert)];
  for (const section of ordered) {
    out.push(`### ${section.alert ? '⚠️ ' : ''}${escapeMarkdown(section.title)}`, '');
    for (const entry of section.lines) out.push(`- ${escapeMarkdown(entry)}`);
    out.push('');
  }
  out.push(...report.footer.map((f) => `> ${escapeMarkdown(f)}`));
  return `<div dir="rtl">\n\n${out.join('\n')}\n\n</div>\n`;
}

/** The machine-readable copy: without the declared values and stored settings, which the report does not need. */
export function toJson(value: CheckReport | RunResult): string {
  return JSON.stringify(value, (key, field) => (['desired', 'values', 'stored', 'absolute'].includes(key) ? undefined : field), 2);
}
