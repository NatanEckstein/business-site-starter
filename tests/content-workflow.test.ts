import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { guardContentArgs, parseContentArgs } from '../scripts/content';

/**
 * The Content workflow (.github/workflows/content.yml) as GitHub runs it: the
 * Guard step's own script and the Content step's own script, read from the
 * workflow file and run in bash with the inputs as environment variables, the
 * way the workflow passes them. `npm` is a stub that records its arguments, so
 * no database is opened and nothing is written. The runners are Linux; a
 * machine without bash skips this file (CI always runs it).
 */
const hasBash = spawnSync('bash', ['-c', 'true']).status === 0;

const workflow = readFileSync('.github/workflows/content.yml', 'utf8');
const databaseWorkflow = readFileSync('.github/workflows/database.yml', 'utf8');

interface Step {
  /** Environment variable → the input it is taken from (`${{ inputs.x }}`). */
  inputs: Record<string, string>;
  script: string;
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/**
 * One step of the workflow, by name: its `env` taken from inputs, and its
 * script — the `run: |` block, or the file a `run: bash <file>` line runs.
 */
function step(name: string, source = workflow): Step {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  expect(start, `step "${name}" in content.yml`).toBeGreaterThan(-1);
  const stepIndent = indentOf(lines[start]!);
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && indentOf(line) <= stepIndent) break;
    body.push(line);
  }
  const keyIndent = stepIndent + 2;
  const block = (key: string) => {
    const at = body.findIndex((line) => line === `${' '.repeat(keyIndent)}${key}`);
    expect(at, `${key} in step "${name}"`).toBeGreaterThan(-1);
    const out: string[] = [];
    for (const line of body.slice(at + 1)) {
      if (line.trim() && indentOf(line) <= keyIndent) break;
      out.push(line);
    }
    return out;
  };
  const inputs: Record<string, string> = {};
  for (const line of block('env:')) {
    const match = /^\s+([A-Z_]+): \$\{\{ inputs\.([a-z_]+) \}\}$/.exec(line);
    if (match) inputs[match[1]!] = match[2]!;
  }
  const file = body.map((line) => /^\s+run: bash (\S+)$/.exec(line)?.[1]).find(Boolean);
  const script = file ? readFileSync(file, 'utf8') : block('run: |').map((line) => line.slice(keyIndent + 2)).join('\n');
  return { inputs, script };
}

/** The workflow's own defaults: a run started from the form without changing a field. */
const DEFAULTS = { environment: 'preview', action: 'check', force: 'false', only: '', publish: 'auto', id: '', confirm: '' };
type Inputs = Partial<typeof DEFAULTS>;

function run(stepName: string, given: Inputs, extra: Record<string, string> = {}, source = workflow) {
  const { inputs, script } = step(stepName, source);
  const values = { ...DEFAULTS, ...given };
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', ...extra };
  for (const [variable, input] of Object.entries(inputs)) env[variable] = values[input as keyof typeof values] ?? '';
  // GitHub runs a step's script with `bash -e {0}`, and sets no NODE_ENV (which the type asks for).
  const result = spawnSync('bash', ['-e', '-c', script], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
}

const guard = (given: Inputs, ref = given.environment === 'production' ? 'refs/heads/main' : 'refs/heads/preview') =>
  run('Guard', given, { GITHUB_REF: ref, GITHUB_REF_NAME: ref.replace(/^refs\/heads\//, '') });

describe.skipIf(!hasBash)('the Content workflow guard', () => {
  it('reads every input it checks from the form', () => {
    expect(step('Guard').inputs).toEqual({ ENVIRONMENT: 'environment', ACTION: 'action', FORCE: 'force', ONLY: 'only', ID: 'id', CONFIRM: 'confirm' });
  });

  it('lets the optional fields stay empty', () => {
    // The form's own defaults: check, everything in code, no id.
    expect(guard({})).toMatchObject({ code: 0 });
    for (const action of ['check', 'add', 'update', 'replace'] as const) {
      expect(guard({ action, force: 'false', only: '', id: '' }), action).toMatchObject({ code: 0 });
    }
    expect(guard({ environment: 'production', action: 'replace', only: '', id: '', confirm: 'production' })).toMatchObject({ code: 0 });
    // force with check needs no id: the check is what gives it.
    expect(guard({ action: 'check', force: 'true', id: '' })).toMatchObject({ code: 0 });
  });

  it('accepts what the fields are for', () => {
    for (const only of ['service', 'page/about', 'settings.navigation', 'entries', 'service,settings.navigation', 'service, page/about-us', 'case_study']) {
      expect(guard({ action: 'replace', only }), only).toMatchObject({ code: 0 });
    }
    expect(guard({ action: 'update', force: 'true', id: '3f9a1c2b7d01' })).toMatchObject({ code: 0 });
    expect(guard({ action: 'replace', id: '3f9a1c2b7d01' })).toMatchObject({ code: 0 });
    for (const id of ['run_0a1b2c3d4e', 'last']) expect(guard({ action: 'undo', id }), id).toMatchObject({ code: 0 });
  });

  it('refuses characters outside each field', () => {
    for (const only of ['service;id', 'service $(id)', 'page/`id`', 'Service', 'page/אודות', 'service|x', "service'", 'service\nsettings;x', 'service\n']) {
      const result = guard({ action: 'replace', only });
      expect(result.code, JSON.stringify(only)).toBe(1);
      expect(result.output, JSON.stringify(only)).toContain("'only' may hold");
    }
    for (const id of ['3f9a-1c2b', '3F9A1C2B', 'run 1', '$(id)', 'run_1;x', 'last\nx;y', 'abc\n']) {
      const result = guard({ action: 'undo', id });
      expect(result.code, JSON.stringify(id)).toBe(1);
      expect(result.output, JSON.stringify(id)).toContain("'id' is a plan id or a run id");
    }
  });

  it('still asks for the id where the action needs it', () => {
    for (const action of ['add', 'update', 'replace'] as const) {
      const result = guard({ action, force: 'true', id: '' });
      expect(result.code, action).toBe(1);
      expect(result.output).toContain('force needs the plan id');
    }
    const undo = guard({ action: 'undo', id: '' });
    expect(undo.code).toBe(1);
    expect(undo.output).toContain('undo needs the run id');
  });

  it('still asks for the confirmation before any write to production', () => {
    for (const action of ['add', 'update', 'replace', 'undo'] as const) {
      for (const confirm of ['', 'Production', 'yes']) {
        const result = guard({ environment: 'production', action, id: 'last', confirm });
        expect(result.code, `${action} ${confirm}`).toBe(1);
        expect(result.output).toContain('Writing to production');
      }
    }
    expect(guard({ environment: 'production', action: 'check', confirm: '' })).toMatchObject({ code: 0 });
    const branch = guard({ environment: 'production', action: 'check' }, 'refs/heads/feature');
    expect(branch.code).toBe(1);
    expect(branch.output).toContain('from main only');
  });
});

describe.skipIf(!hasBash)('the Content workflow command', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'content-workflow-'));
  const argsFile = path.join(dir, 'args');
  // A stand-in for npm: records the arguments, one per NUL, and runs nothing.
  writeFileSync(path.join(dir, 'npm'), '#!/usr/bin/env bash\nprintf \'%s\\0\' "$@" > "$ARGS_FILE"\n');
  chmodSync(path.join(dir, 'npm'), 0o755);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** The arguments the Content step gives `npm run content`, after `--`. */
  function command(given: Inputs): string[] {
    rmSync(argsFile, { force: true });
    const result = run('Content', given, {
      PATH: `${dir}${path.delimiter}${process.env.PATH ?? ''}`,
      ARGS_FILE: argsFile,
      // Placeholders the step only checks are set; the stub opens nothing.
      CONTENT_DB_URL: 'libsql://content.invalid',
      ADMIN_DB_URL: 'libsql://admin.invalid',
    });
    expect(result.code, result.output).toBe(0);
    const args = readFileSync(argsFile, 'utf8').split('\0').slice(0, -1);
    expect(args.slice(0, 4)).toEqual(['run', '-s', 'content', '--']);
    return args.slice(4);
  }

  it('reads every input it passes from the form', () => {
    const { inputs } = step('Content');
    expect(inputs).toMatchObject({ ENVIRONMENT: 'environment', ACTION: 'action', FORCE: 'force', ONLY: 'only', PUBLISH: 'publish', ID: 'id', CONTENT_CONFIRM: 'confirm' });
  });

  it('leaves out the empty optional fields, and the command accepts what it gets', () => {
    const args = command({ action: 'replace', force: 'false', only: '', id: '' });
    expect(args).toEqual(['replace', '--publish', 'auto', '--report', 'content-report.json']);
    const parsed = parseContentArgs(args, {});
    expect(parsed).toMatchObject({ action: 'replace', force: false, only: [], plan: null });
    expect(() => guardContentArgs(parsed, 'preview')).not.toThrow();
  });

  it('passes the optional fields when they hold a value', () => {
    const args = command({ action: 'update', force: 'true', only: 'service,settings.navigation', id: '3f9a1c2b7d01', publish: 'draft' });
    expect(args).toEqual(['update', '--plan', '3f9a1c2b7d01', '--force', '--only', 'service,settings.navigation', '--publish', 'draft', '--report', 'content-report.json']);
    expect(parseContentArgs(args, {})).toMatchObject({ action: 'update', force: true, only: ['service', 'settings.navigation'], plan: '3f9a1c2b7d01', publish: 'draft' });
    expect(command({ action: 'undo', id: 'last' })).toEqual(['undo', 'last', '--publish', 'auto', '--report', 'content-report.json']);
  });

  it('keeps the confirmation for production in the command too', () => {
    const args = command({ environment: 'production', action: 'replace' });
    expect(() => guardContentArgs(parseContentArgs(args, { CONTENT_CONFIRM: '' }), 'production')).toThrow(/Production/);
    expect(() => guardContentArgs(parseContentArgs(args, { CONTENT_CONFIRM: 'production' }), 'production')).not.toThrow();
  });
});

/** The jobs of a workflow, each with its own text, from the `jobs:` section. */
function jobs(source: string): Record<string, string> {
  const lines = source.split('\n');
  const start = lines.indexOf('jobs:');
  const out: Record<string, string> = {};
  let current = '';
  for (const line of lines.slice(start + 1)) {
    const name = /^  ([a-z-]+):$/.exec(line)?.[1];
    if (name) current = name;
    if (current) out[current] = `${out[current] ?? ''}${line}\n`;
  }
  return out;
}

describe.skipIf(!hasBash)('where the Content and Database workflows take their secrets from', () => {
  function source(environment: string, set: { production?: boolean; preview?: boolean }) {
    const dir = mkdtempSync(path.join(tmpdir(), 'secrets-source-'));
    const output = path.join(dir, 'output');
    writeFileSync(output, '');
    const result = spawnSync('bash', ['.github/scripts/secrets-source.sh'], {
      env: { PATH: process.env.PATH ?? '', ENVIRONMENT: environment, GITHUB_OUTPUT: output,
        PRODUCTION_SET: String(Boolean(set.production)), PREVIEW_SET: String(Boolean(set.preview)) } as Record<string, string> as NodeJS.ProcessEnv,
      encoding: 'utf8',
    });
    const written = readFileSync(output, 'utf8');
    rmSync(dir, { recursive: true, force: true });
    return { code: result.status, output: `${result.stdout}${result.stderr}`, source: /source=(\w+)/.exec(written)?.[1] };
  }

  it('uses repository secrets named for the environment when they are set, and the GitHub environment otherwise', () => {
    expect(source('production', { production: true })).toMatchObject({ code: 0, source: 'repository' });
    expect(source('preview', { preview: true })).toMatchObject({ code: 0, source: 'repository' });
    // The other environment's repository secrets never count.
    expect(source('production', { preview: true })).toMatchObject({ code: 0, source: 'environment' });
    expect(source('preview', { production: true })).toMatchObject({ code: 0, source: 'environment' });
    expect(source('production', {})).toMatchObject({ code: 0, source: 'environment' });
    expect(source('staging', { production: true }).code).toBe(1);
  });

  for (const [name, text] of [['Content', workflow], ['Database', databaseWorkflow]] as const) {
    it(`${name}: the job that reads repository secrets reads only the chosen environment's, and names no GitHub environment`, () => {
      const all = jobs(text);
      const repository = Object.entries(all).find(([, body]) => body.includes("needs.route.outputs.source == 'repository'"))?.[1] ?? '';
      const environment = Object.entries(all).find(([, body]) => body.includes("needs.route.outputs.source == 'environment'"))?.[1] ?? '';
      expect(repository).not.toBe('');
      expect(environment).not.toBe('');
      expect(repository).not.toMatch(/^\s+environment:/m);
      expect(environment).toMatch(/^    environment: \$\{\{ inputs\.environment \}\}$/m);
      // Every secret the repository job reads is prefixed and chosen by the environment, with no fallback to the other.
      for (const line of repository.split('\n').filter((l) => l.includes('secrets.'))) {
        const match = /\$\{\{ inputs\.environment == 'production' && secrets\.PRODUCTION_([A-Z0-9_]+) \|\| inputs\.environment == 'preview' && secrets\.PREVIEW_([A-Z0-9_]+) \|\| '' \}\}$/.exec(line);
        expect(match, line).not.toBeNull();
        expect(match![1]).toBe(match![2]);
        expect(line.trim().startsWith(`${match![1]}:`), line).toBe(true);
      }
      // The environment job reads the unprefixed names only.
      for (const line of environment.split('\n').filter((l) => l.includes('secrets.'))) {
        expect(line, line).toMatch(/^\s+([A-Z0-9_]+): \$\{\{ secrets\.\1 \}\}$/);
      }
      // The deciding job sees only whether a name is set.
      for (const line of all.route!.split('\n').filter((l) => l.includes('secrets.'))) {
        expect(line, line).toMatch(/\$\{\{ secrets\.(PRODUCTION|PREVIEW)_CONTENT_DB_URL != '' \}\}$/);
      }
    });
  }

  it('Content: both jobs run the same command with the same inputs', () => {
    const all = jobs(workflow);
    const contentSteps = Object.values(all).filter((body) => body.includes('- name: Content'));
    expect(contentSteps).toHaveLength(2);
    for (const body of contentSteps) {
      expect(body).toContain('run: bash .github/scripts/content.sh');
      for (const input of ['ENVIRONMENT: ${{ inputs.environment }}', 'ACTION: ${{ inputs.action }}', 'FORCE: ${{ inputs.force }}', 'ONLY: ${{ inputs.only }}', 'PUBLISH: ${{ inputs.publish }}', 'ID: ${{ inputs.id }}', 'CONTENT_CONFIRM: ${{ inputs.confirm }}']) {
        expect(body).toContain(input);
      }
    }
  });
});

describe.skipIf(!hasBash)('the Database workflow guard', () => {
  const guardDb = (given: { environment: string; mode: string; confirm?: string }, ref: string) => {
    const { script } = step('Guard', databaseWorkflow);
    const result = spawnSync('bash', ['-e', '-c', script], {
      env: { PATH: process.env.PATH ?? '', GITHUB_REF: ref, ENVIRONMENT: given.environment, MODE: given.mode, CONFIRM: given.confirm ?? '' } as Record<string, string> as NodeJS.ProcessEnv,
      encoding: 'utf8',
    });
    return { code: result.status, output: `${result.stdout}${result.stderr}` };
  };

  it('updates production from main only, and applies only with the environment typed', () => {
    expect(guardDb({ environment: 'production', mode: 'check' }, 'refs/heads/main').code).toBe(0);
    expect(guardDb({ environment: 'production', mode: 'check' }, 'refs/heads/feature')).toMatchObject({ code: 1 });
    expect(guardDb({ environment: 'production', mode: 'apply', confirm: 'production' }, 'refs/heads/main').code).toBe(0);
    expect(guardDb({ environment: 'production', mode: 'apply', confirm: 'preview' }, 'refs/heads/main').code).toBe(1);
    expect(guardDb({ environment: 'preview', mode: 'apply', confirm: 'preview' }, 'refs/heads/feature').code).toBe(0);
    expect(guardDb({ environment: 'preview', mode: 'apply', confirm: '' }, 'refs/heads/preview').code).toBe(1);
  });
});
