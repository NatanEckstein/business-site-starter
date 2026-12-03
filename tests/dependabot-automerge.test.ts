import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEPENDABOT, POLICY, decide, decideWithLockfile, parseUpdates, productionLockChanges, summary, type PullRequest } from '../.github/scripts/dependabot-automerge';

/**
 * Which Dependabot pull requests merge themselves after CI. The commit
 * messages below are Dependabot's own, copied from this repository's pull
 * requests (trimmed of links); the routine ones keep that exact shape with
 * routine versions.
 */
const metadata = (entries: string[]) => ['---', 'updated-dependencies:', ...entries, '...', '', `Signed-off-by: ${DEPENDABOT} <support@github.com>`].join('\n');
const entry = (name: string, version: string, type: string, update: string, group?: string) =>
  [`- dependency-name: ${name}`, `  dependency-version: ${version}`, `  dependency-type: ${type}`, `  update-type: version-update:semver-${update}`, ...(group ? [`  dependency-group: ${group}`] : [])].join('\n');

// #9: the development group with four majors, from before majors left the groups.
const developmentMajors = [
  'Bump the development group with 4 updates',
  '',
  'Bumps the development group with 4 updates: @types/node, eslint, tailwindcss and typescript.',
  '',
  metadata([
    entry('"@types/node"', '26.6.6', 'direct:development', 'major', 'development'),
    entry('eslint', '10.14.0', 'direct:development', 'major', 'development'),
    entry('tailwindcss', '4.3.5', 'direct:development', 'major', 'development'),
    entry('typescript', '7.0.2', 'direct:development', 'major', 'development'),
  ]),
].join('\n');

// #11: the production group.
const production = [
  'Build(deps): Bump @libsql/client',
  '',
  'Bumps the production group with 1 update in the / directory: @libsql/client.',
  '',
  metadata([entry('"@libsql/client"', '0.18.0', 'direct:production', 'minor', 'production')]),
].join('\n');

// #14: a major in a pull request of its own.
const eslintMajor = ['Build(deps-dev): Bump eslint from 9.39.5 to 10.14.0', '', metadata([entry('eslint', '10.14.0', 'direct:development', 'major')])].join('\n');

// #5: an action's major, from before actions were grouped.
const checkoutMajor = ['Bump actions/checkout from 5.1.0 to 7.0.1', '', metadata([entry('actions/checkout', '7.0.1', 'direct:production', 'major')])].join('\n');

const developmentRoutine = [
  'Build(deps-dev): Bump the development group with 2 updates',
  '',
  metadata([entry('vitest', '5.1.1', 'direct:development', 'patch', 'development'), entry('autoprefixer', '10.7.0', 'direct:development', 'minor', 'development')]),
].join('\n');

const actionsRoutine = [
  'Bump actions/setup-node from 7.1.0 to 7.2.0 in the github-actions group',
  '',
  metadata([entry('actions/setup-node', '7.2.0', 'direct:production', 'minor', 'github-actions')]),
].join('\n');

const npmPr = (message: string, extra: Partial<PullRequest> = {}): PullRequest => ({
  headRef: 'dependabot/npm_and_yarn/development-0a1b2c3d4e',
  commits: [{ author: DEPENDABOT, message }],
  files: ['package-lock.json', 'package.json'],
  ...extra,
});
const actionsPr = (message: string, extra: Partial<PullRequest> = {}): PullRequest => ({
  headRef: 'dependabot/github_actions/github-actions-0a1b2c3d4e',
  commits: [{ author: DEPENDABOT, message }],
  files: ['.github/workflows/ci.yml', '.github/workflows/database.yml'],
  ...extra,
});

describe('reading what Dependabot recorded', () => {
  it('reads every updated dependency, quoted names included', () => {
    expect(parseUpdates(developmentMajors)?.map((u) => [u.name, u.updateType, u.group])).toEqual([
      ['@types/node', 'version-update:semver-major', 'development'],
      ['eslint', 'version-update:semver-major', 'development'],
      ['tailwindcss', 'version-update:semver-major', 'development'],
      ['typescript', 'version-update:semver-major', 'development'],
    ]);
    expect(parseUpdates(eslintMajor)).toEqual([{ name: 'eslint', dependencyType: 'direct:development', updateType: 'version-update:semver-major', group: null }]);
  });

  it('refuses anything that is not exactly that shape', () => {
    expect(parseUpdates('Bump eslint')).toBeNull();
    // never closed
    expect(parseUpdates(developmentRoutine.replace('\n...\n', '\n'))).toBeNull();
    // an unknown line inside the block
    expect(parseUpdates(developmentRoutine.replace('  update-type: version-update:semver-patch', 'update-type: version-update:semver-patch'))).toBeNull();
    // a key given twice
    expect(parseUpdates(developmentRoutine.replace('  dependency-group: development', '  dependency-group: development\n  dependency-group: production'))).toBeNull();
    // an entry without its update type
    expect(parseUpdates(developmentRoutine.replace('  update-type: version-update:semver-patch\n', ''))).toBeNull();
    expect(parseUpdates(metadata([]))).toBeNull();
  });
});

describe('what merges by itself', () => {
  it('merges minor and patch updates of development tools, in their group', () => {
    const decision = decide(npmPr(developmentRoutine));
    expect(decision.merge).toBe(true);
    expect(decision.updates.map((u) => u.name)).toEqual(['vitest', 'autoprefixer']);
  });

  it("merges minor and patch updates of GitHub's own actions, in their group", () => {
    expect(decide(actionsPr(actionsRoutine)).merge).toBe(true);
  });

  it('leaves what the site runs to a person', () => {
    expect(decide(npmPr(production, { headRef: 'dependabot/npm_and_yarn/production-e261905c6c' })).merge).toBe(false);
  });

  it('leaves every major version to a person, grouped or not', () => {
    expect(decide(npmPr(developmentMajors)).merge).toBe(false);
    expect(decide(npmPr(eslintMajor, { headRef: 'dependabot/npm_and_yarn/eslint-10.14.0' })).merge).toBe(false);
    expect(decide(actionsPr(checkoutMajor, { headRef: 'dependabot/github_actions/actions/checkout-7.0.1' })).merge).toBe(false);
    const majorInGroup = developmentRoutine.replace('semver-minor', 'semver-major');
    expect(decide(npmPr(majorInGroup)).merge).toBe(false);
  });

  it('leaves security updates to a person: they are never in the routine groups', () => {
    const security = ['Bump picomatch from 4.0.7 to 4.0.8', '', metadata([entry('picomatch', '4.0.8', 'indirect', 'patch')])].join('\n');
    expect(decide(npmPr(security, { headRef: 'dependabot/npm_and_yarn/picomatch-4.0.8' })).merge).toBe(false);
    const securityGroup = developmentRoutine.replace(/dependency-group: development/g, 'dependency-group: security-development');
    expect(decide(npmPr(securityGroup)).merge).toBe(false);
  });

  it('leaves third-party actions to a person', () => {
    const thirdParty = actionsRoutine.replaceAll('actions/setup-node', 'someone/setup-thing');
    expect(decide(actionsPr(thirdParty)).merge).toBe(false);
  });

  it('refuses a group whose entries are not all development dependencies', () => {
    const mixed = developmentRoutine.replace('dependency-type: direct:development', 'dependency-type: direct:production');
    expect(decide(npmPr(mixed)).merge).toBe(false);
  });

  it('refuses a branch someone else has touched', () => {
    expect(decide(npmPr(developmentRoutine, { commits: [{ author: DEPENDABOT, message: developmentRoutine }, { author: 'someone', message: 'fix' }] })).merge).toBe(false);
    expect(decide(npmPr(developmentRoutine, { commits: [{ author: 'someone', message: developmentRoutine }] })).merge).toBe(false);
    expect(decide(npmPr(developmentRoutine, { commits: [{ author: null, message: developmentRoutine }] })).merge).toBe(false);
  });

  it('refuses a change outside the files the update is allowed to touch', () => {
    expect(decide(npmPr(developmentRoutine, { files: ['package.json', 'package-lock.json', '.github/scripts/dependabot-automerge.ts'] })).merge).toBe(false);
    expect(decide(npmPr(developmentRoutine, { files: ['.github/workflows/ci.yml'] })).merge).toBe(false);
    expect(decide(actionsPr(actionsRoutine, { files: ['.github/workflows/ci.yml', 'package.json'] })).merge).toBe(false);
    expect(decide(actionsPr(actionsRoutine, { files: ['.github/dependabot.yml'] })).merge).toBe(false);
    expect(decide(npmPr(developmentRoutine, { files: [] })).merge).toBe(false);
  });

  it('refuses a group of the other ecosystem and branches that are not Dependabot updates', () => {
    expect(decide(npmPr(actionsRoutine)).merge).toBe(false);
    expect(decide(actionsPr(developmentRoutine)).merge).toBe(false);
    expect(decide(npmPr(developmentRoutine, { headRef: 'claude/some-branch' })).merge).toBe(false);
    expect(decide(npmPr(developmentRoutine, { headRef: 'dependabot/bundler/development-0a1b' })).merge).toBe(false);
  });

  it('leaves a development update that moves what the site runs to a person', () => {
    // postcss is listed under devDependencies and is also sanitize-html's parser:
    // npm records it without `dev`, and that is what counts.
    const lock = (postcss: string, eslint: string) => ({ lockfileVersion: 3, packages: {
      '': { devDependencies: { eslint: `^${eslint}`, postcss: `^${postcss}` } },
      'node_modules/postcss': { version: postcss, integrity: `sha512-${postcss}` },
      'node_modules/eslint': { version: eslint, dev: true, integrity: `sha512-${eslint}` },
    } });
    const pr = npmPr(developmentRoutine);
    expect(productionLockChanges(lock('8.5.1', '9.1.0'), lock('8.5.1', '9.2.0'))).toEqual([]);
    expect(decideWithLockfile(pr, { base: lock('8.5.1', '9.1.0'), head: lock('8.5.1', '9.2.0') }).merge).toBe(decide(pr).merge);
    expect(productionLockChanges(lock('8.5.1', '9.1.0'), lock('8.5.2', '9.1.0'))).toEqual(['postcss']);
    expect(decideWithLockfile(pr, { base: lock('8.5.1', '9.1.0'), head: lock('8.5.2', '9.1.0') }).merge).toBe(false);
    // A package added to, or dropped from, what the site runs counts too.
    const added = lock('8.5.1', '9.1.0');
    (added.packages as Record<string, unknown>)['node_modules/new-runtime'] = { version: '1.0.0' };
    expect(productionLockChanges(lock('8.5.1', '9.1.0'), added)).toEqual(['new-runtime']);
    // Unreadable means no.
    expect(decideWithLockfile(pr, null).merge).toBe(false);
    expect(decideWithLockfile(pr, { base: {}, head: lock('8.5.1', '9.1.0') }).merge).toBe(false);
  });

  it('judges the real lockfile: postcss is something the site runs', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { dev?: boolean }> };
    expect(lock.packages['node_modules/postcss']?.dev).not.toBe(true);
    expect(lock.packages['node_modules/eslint']?.dev).toBe(true);
  });

  it('says why, in the job summary', () => {
    const text = summary(17, decide(npmPr(production)));
    expect(text).toContain('#17');
    expect(text).toContain('ממתין לאישור של אדם');
    expect(text).toContain('`@libsql/client`');
  });
});

describe('the configuration the rules rely on', () => {
  const dependabot = readFileSync('.github/dependabot.yml', 'utf8');
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

  /** The lines of one group in dependabot.yml, up to the next key at its level. */
  const group = (name: string) => {
    const match = new RegExp(`\\n( +)${name}:\\n((?:\\1 +.*\\n)+)`).exec(dependabot);
    expect(match, `group ${name} in .github/dependabot.yml`).not.toBeNull();
    return match![2]!;
  };

  it('keeps the routine groups to version updates of minor and patch releases', () => {
    for (const { group: name } of Object.values(POLICY)) {
      const lines = group(name);
      expect(lines).toMatch(/update-types: \[minor, patch\]/);
      expect(lines).not.toMatch(/applies-to/);
    }
    expect(group('development')).toMatch(/dependency-type: development/);
  });

  it('keeps the 7-day cool-down on both ecosystems', () => {
    expect(dependabot.match(/cooldown:\n +default-days: 7\n/g)).toHaveLength(2);
  });

  it('merges only after both CI jobs, with the rules from the base branch', () => {
    const job = ci.slice(ci.indexOf('\n  dependabot-merge:'));
    expect(job).toMatch(/needs: \[verify, e2e\]/);
    expect(job).toMatch(/github\.actor == 'dependabot\[bot\]'/);
    expect(job).toMatch(/ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
    expect(job).toMatch(/--match-head-commit "\$HEAD_SHA"/);
    expect(job).not.toMatch(/npm (ci|install)/);
  });

  it('gives write access to the merge job only', () => {
    expect(ci).toMatch(/\npermissions:\n {2}contents: read\n/);
    const writes = [...ci.matchAll(/^ +[a-z-]+: write/gm)].map((m) => m.index!);
    const mergeJob = ci.indexOf('\n  dependabot-merge:');
    expect(writes.length).toBeGreaterThan(0);
    for (const at of writes) expect(at).toBeGreaterThan(mergeJob);
  });

  it('pins every action to a commit, with the version it is', () => {
    for (const file of ['.github/workflows/ci.yml', '.github/workflows/database.yml']) {
      const uses = [...readFileSync(file, 'utf8').matchAll(/uses: (\S+)(.*)/g)];
      expect(uses.length, file).toBeGreaterThan(0);
      for (const [, ref, comment] of uses) {
        expect(ref, `${file}: ${ref}`).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
        expect(comment, `${file}: ${ref}`).toMatch(/^ # v\d/);
      }
    }
  });
});
