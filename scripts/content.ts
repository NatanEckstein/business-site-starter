/**
 * `npm run content` — load this site's content from code into its databases,
 * as often as needed, for the whole life of the site. docs/CONTENT-FROM-CODE.md.
 *
 *   npm run content                          check: report what would change, write nothing
 *   npm run content -- add                   create what is missing
 *   npm run content -- update                add, and update what nobody changed in the admin
 *   npm run content -- replace               update, and remove what the code no longer has
 *   npm run content -- <mode> --force --plan <id>   also overwrite / remove / recreate protected items
 *   npm run content -- undo <run-id|last>    put back what one run changed
 *   npm run content -- runs                  the last runs in this environment
 *
 * Options:
 *   --only <scope>       types, type/slug, settings, settings.<group>, entries (comma separated)
 *   --publish <p>        auto (default) | publish | draft
 *   --plan <id>          the plan id a check showed: stop if anything changed since
 *   --confirm production required for any write to production
 *   --demo               include the template's example site (src/site/content/demo.ts)
 *   --report <file>      also write the report as JSON
 *
 * The databases are the ones the environment names (APP_ENV, CONTENT_DB_*,
 * ADMIN_DB_*), checked against the stamps bootstrap wrote before anything
 * else happens. Locally that is `.env.local`; in GitHub Actions, the Content
 * workflow passes the environment's own secrets.
 */
import './lib/load-env';
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { assertContentDatabases } from './db/content-preflight';
import { readBootstrapConfig, SetupError } from './db/bootstrap-config';
import { reportBootstrapError } from './db/run';

const MODES = ['check', 'add', 'update', 'replace', 'undo', 'runs'] as const;
type Action = (typeof MODES)[number];

export interface ContentArgs {
  action: Action;
  force: boolean;
  only: string[];
  publish: 'auto' | 'publish' | 'draft';
  plan: string | null;
  run: string | null;
  confirm: string;
  demo: boolean;
  report: string | null;
}

const USAGE = `שימוש: npm run content -- [check|add|update|replace|undo <ריצה>|runs] [--force] [--only <טווח>] [--publish auto|publish|draft] [--plan <מזהה>] [--confirm production] [--demo] [--report <קובץ>]
פירוט: docs/CONTENT-FROM-CODE.md`;

export function parseContentArgs(argv: string[], env: Record<string, string | undefined> = process.env): ContentArgs {
  const args: ContentArgs = {
    action: 'check', force: false, only: [], publish: 'auto', plan: null, run: null,
    confirm: (env.CONTENT_CONFIRM ?? '').trim(), demo: false, report: null,
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new SetupError(`${arg} דורש ערך.\n${USAGE}`);
      i += 1;
      return next.trim();
    };
    if (arg === '--force') args.force = true;
    else if (arg === '--demo') args.demo = true;
    else if (arg === '--only') args.only.push(...value().split(',').map((s) => s.trim()).filter(Boolean));
    else if (arg === '--plan') args.plan = value() || null;
    else if (arg === '--run') args.run = value() || null;
    else if (arg === '--confirm') args.confirm = value();
    else if (arg === '--report') args.report = value();
    else if (arg === '--publish') {
      const publish = value();
      if (publish !== 'auto' && publish !== 'publish' && publish !== 'draft') throw new SetupError(`--publish מקבל auto, publish או draft.\n${USAGE}`);
      args.publish = publish;
    } else if (arg.startsWith('--')) throw new SetupError(`אפשרות לא מוכרת: ${arg}\n${USAGE}`);
    else positional.push(arg.trim());
  }
  if (positional[0]) {
    if (!(MODES as readonly string[]).includes(positional[0])) throw new SetupError(`פעולה לא מוכרת: ${positional[0]}\n${USAGE}`);
    args.action = positional[0] as Action;
  }
  if (args.action === 'undo') {
    args.run = args.run ?? positional[1] ?? null;
    if (!args.run) throw new SetupError(`undo דורש את מזהה הריצה לביטול (או last).\n${USAGE}`);
  } else if (positional.length > 1) {
    throw new SetupError(`ערך לא צפוי: ${positional.slice(1).join(' ')}\n${USAGE}`);
  }
  return args;
}

/** The mistakes that must stop before anything is read: a write to production nobody confirmed, force without a plan. */
export function guardContentArgs(args: ContentArgs, environment: string): void {
  const writes = args.action !== 'check' && args.action !== 'runs';
  if (writes && environment === 'production' && args.confirm !== 'production') {
    throw new SetupError('כתיבה ל-Production דורשת אישור מפורש: --confirm production (ב-workflow: confirm=production). להצגת השינויים בלי לכתוב: check.');
  }
  if (args.force && writes && args.action !== 'undo' && environment !== 'development' && !args.plan) {
    throw new SetupError('force מחוץ לסביבת הפיתוח דורש את מזהה התכנית מבדיקה מקדימה: הריצו check, עברו על הדוח, והריצו שוב עם --plan <מזהה>.');
  }
}

function sourceInfo(): { branch?: string; commit?: string; url?: string } {
  const git = (...gitArgs: string[]) => {
    try {
      return execFileSync('git', gitArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return '';
    }
  };
  const branch = process.env.GITHUB_REF_NAME || git('rev-parse', '--abbrev-ref', 'HEAD');
  const commit = (process.env.GITHUB_SHA || git('rev-parse', 'HEAD')).slice(0, 12);
  const url = process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY
    ? `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : undefined;
  return { ...(branch ? { branch } : {}), ...(commit ? { commit } : {}), ...(url ? { url } : {}) };
}

function output(name: string, value: string): void {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function main(): Promise<number> {
  const args = parseContentArgs(process.argv.slice(2));
  // The mistakes first, before any database is opened.
  guardContentArgs(args, readBootstrapConfig().environment);
  const config = await assertContentDatabases();
  if (!process.env.SESSION_SECRET?.trim()) process.env.SESSION_SECRET = randomBytes(32).toString('hex');

  const sync = await import('../src/core/content/sync');
  const { resetDbClients } = await import('../src/core/db/client');
  const { siteContent, demoContent } = await import('../src/site/content');
  const content = args.demo ? sync.mergeContent(siteContent, demoContent) : siteContent;
  const environment = config.environment;
  const source = sourceInfo();
  const where = [source.branch && `ענף ${source.branch}`, source.commit && `commit ${source.commit}`].filter(Boolean).join(' · ');

  let report: ReturnType<typeof sync.checkReport>;
  let json: string;
  let exitCode = 0;
  try {
    if (args.action === 'runs') {
      const runs = await sync.readRuns();
      console.info(runs.length ? runs.map((run) => [
        run.id, run.startedAt.slice(0, 16).replace('T', ' '), run.mode + (run.force ? '+force' : ''), run.status,
        `${run.changes.length} שינויים`, run.source?.branch ?? '', run.undoneBy ? `בוטלה ב-${run.undoneBy}` : '',
      ].filter(Boolean).join('  ')).join('\n') : 'אין עדיין ריצות רשומות בסביבה הזו.');
      return 0;
    }
    if (args.action === 'check') {
      const check = await sync.checkContent(content, { environment, scope: args.only, publish: args.publish });
      report = sync.checkReport(check);
      json = sync.toJson(check);
      output('plan_id', check.plan.id);
      const blocked = check.plan.problems.length > 0 || check.plan.items.some((item) => item.state === 'invalid');
      if (blocked) exitCode = 1;
    } else {
      const result = args.action === 'undo'
        ? await sync.undoRun(args.run!, { environment, force: args.force, source })
        : await sync.applyContent(content, {
          mode: args.action, force: args.force, scope: args.only, publish: args.publish,
          expectPlan: args.plan ?? undefined, environment, source,
        });
      report = sync.runReport(result);
      json = sync.toJson(result);
      output('plan_id', result.planId);
      if (result.runId) output('run_id', result.runId);
      if (result.status !== 'ok') exitCode = 1;
    }
  } finally {
    resetDbClients();
  }
  if (where) report.facts.splice(1, 0, `מקור: ${where}`);
  console.info(sync.toText(report));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, sync.toMarkdown(report));
  if (args.report) writeFileSync(args.report, json);
  return exitCode;
}

// Run only as a command, not when the tests import the argument parser.
if (process.argv[1] && /scripts[\\/]content\.ts$/.test(process.argv[1])) {
  main().then((code) => process.exit(code)).catch(reportBootstrapError);
}
