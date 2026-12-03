/**
 * Every known advisory in the installed dependency tree — development tools
 * included — as a report that never fails.
 *
 * The gate is a separate CI step, `npm audit --omit=dev --audit-level=high`: a
 * high or critical advisory in anything the site runs fails the build. This
 * report covers the rest. A test runner, linter or CSS build never reaches a
 * visitor, and an advisory against one of them often has no fixed release yet;
 * failing every pull request over it would only teach people to skip the
 * check. Each finding says whether it is in production, which direct
 * dependency brings it in, and whether a fix exists within the current version
 * ranges. What to do with it: docs/DEPENDENCIES.md.
 *
 * In GitHub Actions the report is also the job summary, and each advisory is a
 * warning on the run.
 */
import './lib/load-env';
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

interface Advisory {
  title: string;
  url: string;
  severity: string;
  range: string;
}

interface Vulnerability {
  name: string;
  isDirect: boolean;
  /** An advisory against this package, or the name of a vulnerable dependency. */
  via: Array<Advisory | string>;
  /** The packages that depend on this one and are vulnerable through it. */
  effects: string[];
  fixAvailable: boolean | { name: string; version: string; isSemVerMajor: boolean };
}

/** The parts of `npm audit --json` this report reads. */
export interface AuditJson {
  vulnerabilities?: Record<string, Vulnerability>;
  error?: unknown;
}

export interface Finding {
  package: string;
  severity: string;
  title: string;
  url: string;
  range: string;
  /** Also present in `npm audit --omit=dev`: the site runs it. */
  production: boolean;
  /** The direct dependencies (package.json) that bring it in. */
  via: string[];
  /** `npm audit fix` resolves it without leaving the current version ranges. */
  fixInRange: boolean;
}

const SEVERITY: Record<string, string> = {
  critical: 'קריטית',
  high: 'גבוהה',
  moderate: 'בינונית',
  low: 'נמוכה',
  info: 'מידע',
};
const SEVERITY_ORDER = Object.keys(SEVERITY);

function advisoriesOf(entry: Vulnerability | undefined): Advisory[] {
  return (entry?.via ?? []).filter((item): item is Advisory => typeof item === 'object');
}

/** Walks up from a vulnerable package to the direct dependencies that pull it in. */
function directDependents(report: AuditJson, name: string): string[] {
  const found = new Set<string>();
  const seen = new Set<string>();
  const queue = [name];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current)) continue;
    seen.add(current);
    const entry = report.vulnerabilities?.[current];
    if (!entry) continue;
    if (entry.isDirect) found.add(current);
    queue.push(...entry.effects);
  }
  return [...found].sort();
}

/**
 * One finding per advisory per package, production first, then by severity.
 * `all` is `npm audit --json`; `production` is the same with `--omit=dev`.
 */
export function findings(all: AuditJson, production: AuditJson): Finding[] {
  const out: Finding[] = [];
  for (const entry of Object.values(all.vulnerabilities ?? {})) {
    const inProduction = new Set(advisoriesOf(production.vulnerabilities?.[entry.name]).map((a) => a.url));
    for (const advisory of advisoriesOf(entry)) {
      out.push({
        package: entry.name,
        severity: advisory.severity,
        title: advisory.title,
        url: advisory.url,
        range: advisory.range,
        production: inProduction.has(advisory.url),
        via: directDependents(all, entry.name),
        // An object here is npm proposing a different major of a direct
        // dependency — sometimes a downgrade. Never a fix to take on trust.
        fixInRange: entry.fixAvailable === true,
      });
    }
  }
  const rank = (severity: string) => {
    const index = SEVERITY_ORDER.indexOf(severity);
    return index === -1 ? SEVERITY_ORDER.length : index;
  };
  return out.sort(
    (a, b) =>
      Number(b.production) - Number(a.production) ||
      rank(a.severity) - rank(b.severity) ||
      a.package.localeCompare(b.package),
  );
}

const severityOf = (f: Finding) => SEVERITY[f.severity] ?? f.severity;
const scopeOf = (f: Finding) => (f.production ? 'פרודקשן' : 'פיתוח בלבד');
const viaOf = (f: Finding) => f.via.join(', ') || 'לא ידוע';
const fixOf = (f: Finding) => (f.fixInRange ? 'npm audit fix' : 'אין בטווחי הגרסאות הנוכחיים');

/** The job summary: a table, and what the gate does with it. */
export function markdown(list: Finding[]): string {
  if (list.length === 0) return '### בדיקת תלויות\n\nאין פגיעויות ידועות באף תלות.\n';
  return [
    '### בדיקת תלויות (דיווח בלבד)',
    '',
    '| חומרה | חבילה | היקף | דרך | פגיעות | תיקון |',
    '|---|---|---|---|---|---|',
    ...list.map(
      (f) =>
        `| ${severityOf(f)} | \`${f.package}\` \`${f.range}\` | ${scopeOf(f)} | ${viaOf(f)} | [${f.title}](${f.url}) | ${f.fixInRange ? '`npm audit fix`' : fixOf(f)} |`,
    ),
    '',
    'פגיעות בחומרה גבוהה או קריטית בפרודקשן מכשילה את השלב הבא (`npm audit --omit=dev --audit-level=high`). כל השאר מדווח כאן ואינו מכשיל.',
    'אין להריץ `npm audit fix --force`. מה עושים עם כל ממצא: docs/DEPENDENCIES.md.',
    '',
  ].join('\n');
}

function audit(omitDev: boolean): AuditJson | null {
  const args = ['audit', '--json', ...(omitDev ? ['--omit=dev'] : [])];
  // npm exits non-zero whenever it finds something; the JSON is what matters.
  const result = spawnSync('npm', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
  try {
    const parsed = JSON.parse(result.stdout) as AuditJson;
    return parsed.error ? null : parsed;
  } catch {
    return null;
  }
}

/** Workflow-command escaping: the message, then a property value. */
const escapeData = (text: string) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (text: string) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

function main(): void {
  const all = audit(false);
  const production = audit(true);
  if (!all || !production) {
    console.warn('npm audit לא החזיר דוח (האם יש גישה ל-registry?). לא נבדק דבר.');
    if (process.env.GITHUB_ACTIONS) console.info('::warning title=בדיקת תלויות::npm audit לא החזיר דוח; לא נבדק דבר.');
    return;
  }

  const list = findings(all, production);
  if (list.length === 0) {
    console.info('אין פגיעויות ידועות באף תלות.');
  } else {
    const count = list.length === 1 ? 'פגיעות ידועה אחת' : `${list.length} פגיעויות ידועות`;
    console.info(`${count} (דיווח בלבד; השער לפרודקשן הוא npm audit --omit=dev --audit-level=high):`);
    for (const f of list) {
      console.info(`  ${severityOf(f)} · ${f.package} ${f.range} · ${scopeOf(f)} · דרך ${viaOf(f)} · תיקון: ${fixOf(f)}`);
      console.info(`    ${f.title} ${f.url}`);
    }
  }

  if (process.env.GITHUB_ACTIONS) {
    for (const f of list) {
      const title = escapeProperty(`פגיעות בחומרה ${severityOf(f)} ב-${f.package} (${scopeOf(f)})`);
      console.info(`::warning title=${title}::${escapeData(`${f.title} · ${f.url} · דרך ${viaOf(f)}`)}`);
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown(list));
}

// Run only as a command, so the tests can import the functions above.
if (process.argv[1] && /deps-audit\.ts$/.test(process.argv[1])) main();
