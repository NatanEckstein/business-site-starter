/**
 * Whether a Dependabot pull request may merge itself once CI has passed.
 *
 * Run by the last job of .github/workflows/ci.yml, which runs only after both
 * CI jobs have passed on a pull request that Dependabot opened and Dependabot
 * last pushed to. That job takes this file from the base branch, never from
 * the pull request, and runs it with plain Node: it installs nothing, so no
 * dependency code runs where the token can write.
 *
 * What may merge itself is deliberately narrow: Dependabot's weekly minor and
 * patch updates of development tools (the `development` group) and of GitHub's
 * own actions (the `github-actions` group). Both groups are version updates
 * only, so every release in them is at least 7 days old (the cool-down in
 * .github/dependabot.yml). Everything else waits for a person: what the site
 * runs (the `production` group), every major version, security updates
 * (they skip the cool-down), third-party actions, and any branch someone else
 * has pushed to. Why: docs/DEPENDENCIES.md.
 *
 * The rules read what Dependabot recorded in its commit (the
 * `updated-dependencies` block) and check it against what the pull request
 * actually changes. Anything unexpected is a "no", never a guess.
 */
import { appendFileSync } from 'node:fs';

export const DEPENDABOT = 'dependabot[bot]';

/** What may merge itself, per ecosystem (the second part of Dependabot's branch name). */
export const POLICY = {
  npm_and_yarn: {
    group: 'development',
    dependencyType: 'direct:development',
    name: /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/,
    file: /^package(-lock)?\.json$/,
  },
  github_actions: {
    group: 'github-actions',
    dependencyType: null,
    // GitHub's own actions only; a third-party action's update waits for a person.
    name: /^actions\/[a-z0-9._-]+$/,
    file: /^\.github\/workflows\/[^/]+\.ya?ml$/,
  },
} as const;

export const ROUTINE_UPDATE_TYPES: readonly string[] = ['version-update:semver-minor', 'version-update:semver-patch'];

export interface Commit {
  /** The GitHub account the commit belongs to, if any. */
  author: string | null;
  message: string;
}

export interface PullRequest {
  headRef: string;
  commits: Commit[];
  files: string[];
}

export interface Update {
  name: string;
  dependencyType: string;
  updateType: string;
  group: string | null;
}

export interface Decision {
  merge: boolean;
  reason: string;
  updates: Update[];
}

/**
 * The `updated-dependencies` block of a Dependabot commit message, or null if
 * there is none or it is not in the shape Dependabot writes.
 */
export function parseUpdates(message: string): Update[] | null {
  const lines = message.replace(/\r\n/g, '\n').split('\n');
  const start = lines.indexOf('updated-dependencies:');
  if (start < 0) return null;
  const entries: Array<Record<string, string>> = [];
  let closed = false;
  for (const line of lines.slice(start + 1)) {
    if (line === '...') {
      closed = true;
      break;
    }
    const match = /^(- | {2})([a-z-]+): (.+)$/.exec(line);
    if (!match) return null;
    const [, lead, key, raw] = match as unknown as [string, string, string, string];
    if (lead === '- ') entries.push({});
    const entry = entries.at(-1);
    if (!entry || key in entry) return null;
    entry[key] = raw.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  }
  if (!closed || !entries.length) return null;
  const updates: Update[] = [];
  for (const entry of entries) {
    const name = entry['dependency-name'];
    const dependencyType = entry['dependency-type'];
    const updateType = entry['update-type'];
    if (!name || !dependencyType || !updateType) return null;
    updates.push({ name, dependencyType, updateType, group: entry['dependency-group'] ?? null });
  }
  return updates;
}

function no(reason: string, updates: Update[] = []): Decision {
  return { merge: false, reason, updates };
}

export function decide(pr: PullRequest): Decision {
  const ecosystem = /^dependabot\/([a-z_]+)\//.exec(pr.headRef)?.[1];
  if (ecosystem !== 'npm_and_yarn' && ecosystem !== 'github_actions') {
    return no(`הענף ${pr.headRef} אינו עדכון npm או GitHub Actions של Dependabot.`);
  }
  const policy = POLICY[ecosystem];

  if (pr.commits.length !== 1) return no(`בענף ${pr.commits.length} קומיטים; עדכון של Dependabot הוא קומיט אחד. מישהו נגע בענף, ולכן אדם מאשר.`);
  const [commit] = pr.commits as [Commit];
  if (commit.author !== DEPENDABOT) return no(`הקומיט שייך ל-${commit.author ?? 'משתמש לא מזוהה'}, לא ל-Dependabot.`);

  const updates = parseUpdates(commit.message);
  if (!updates) return no('בהודעת הקומיט אין את פרטי העדכון בפורמט של Dependabot.');

  const outside = updates.filter((u) => u.group !== policy.group);
  if (outside.length) {
    return no(
      `העדכון אינו בקבוצת ${policy.group} (${outside.map((u) => u.group ?? 'בלי קבוצה').join(', ')}). ` +
        'עדכוני production, גרסאות ראשיות ועדכוני אבטחה ממתינים לאישור של אדם.',
      updates,
    );
  }
  const major = updates.filter((u) => !ROUTINE_UPDATE_TYPES.includes(u.updateType));
  if (major.length) return no(`גרסה ראשית או סוג עדכון לא שגרתי: ${major.map((u) => `${u.name} (${u.updateType})`).join(', ')}.`, updates);
  if (policy.dependencyType) {
    const wrongType = updates.filter((u) => u.dependencyType !== policy.dependencyType);
    if (wrongType.length) return no(`לא תלות פיתוח ישירה: ${wrongType.map((u) => `${u.name} (${u.dependencyType})`).join(', ')}.`, updates);
  }
  const unexpected = updates.filter((u) => !policy.name.test(u.name));
  if (unexpected.length) return no(`תלות שאינה ברשימה המותרת למיזוג אוטומטי: ${unexpected.map((u) => u.name).join(', ')}.`, updates);

  if (!pr.files.length) return no('בקשת המיזוג אינה משנה אף קובץ.', updates);
  const otherFiles = pr.files.filter((f) => !policy.file.test(f));
  if (otherFiles.length) return no(`בקשת המיזוג משנה קבצים מעבר לעדכון עצמו: ${otherFiles.join(', ')}.`, updates);

  return {
    merge: true,
    reason: `${updates.length === 1 ? 'עדכון שגרתי אחד' : `${updates.length} עדכונים שגרתיים`} בקבוצת ${policy.group}, אחרי שכל בדיקות CI עברו.`,
    updates,
  };
}

/**
 * The lockfile entries the site itself runs — everything npm does not mark
 * `dev` — that differ between two lockfiles, or null when either is not a
 * lockfile npm wrote.
 *
 * Dependabot's metadata names the packages in `package.json` it bumped, not
 * everything the lockfile moved with them, and a package listed under
 * `devDependencies` can be what the site runs as well: `postcss` is a
 * development tool here and the parser inside `sanitize-html`. A routine
 * development update that moves any of these waits for a person.
 */
export function productionLockChanges(base: unknown, head: unknown): string[] | null {
  const packagesOf = (lock: unknown): Record<string, unknown> | null => {
    const packages = (lock as { packages?: unknown } | null)?.packages;
    return packages && typeof packages === 'object' && !Array.isArray(packages) ? (packages as Record<string, unknown>) : null;
  };
  const before = packagesOf(base);
  const after = packagesOf(head);
  if (!before || !after) return null;
  const runs = (entry: unknown): boolean => Boolean(entry) && (entry as { dev?: unknown }).dev !== true;
  const changed: string[] = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    // The root entry repeats package.json, which the rules above already judge.
    if (key === '') continue;
    if (!runs(before[key]) && !runs(after[key])) continue;
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) changed.push(key.replace(/^node_modules\//, ''));
  }
  return changed;
}

/** `decide`, then the lockfile: what the site runs must be exactly what it was. */
export function decideWithLockfile(pr: PullRequest, lockfiles: { base: unknown; head: unknown } | null): Decision {
  const decision = decide(pr);
  if (!decision.merge || !pr.files.includes('package-lock.json')) return decision;
  const changed = lockfiles ? productionLockChanges(lockfiles.base, lockfiles.head) : null;
  if (!changed) return no('לא ניתן היה להשוות את package-lock.json, ולכן אדם מאשר.', decision.updates);
  if (changed.length) {
    return no(`העדכון משנה גם חבילות שהאתר עצמו מריץ: ${changed.slice(0, 10).join(', ')}${changed.length > 10 ? ' ועוד' : ''}. אדם מאשר.`, decision.updates);
  }
  return decision;
}

export function summary(pr: number, decision: Decision): string {
  const rows = decision.updates.map((u) => `| \`${u.name}\` | ${u.updateType.replace('version-update:semver-', '')} | ${u.group ?? 'ללא'} |`);
  return [
    `### עדכון Dependabot #${pr}: ${decision.merge ? 'ממוזג אוטומטית' : 'ממתין לאישור של אדם'}`,
    '',
    decision.reason,
    '',
    ...(rows.length ? ['| תלות | סוג | קבוצה |', '|---|---|---|', ...rows, ''] : []),
  ].join('\n');
}

async function github<T>(path: string): Promise<T> {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  const response = await fetch(`${api}/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub API ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

/** A file's JSON at one commit, or null when it cannot be read. */
async function jsonAt(file: string, ref: string): Promise<unknown> {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  const response = await fetch(`${api}/repos/${process.env.GITHUB_REPOSITORY}/contents/${file}?ref=${encodeURIComponent(ref)}`, {
    headers: {
      // The raw file, whatever its size (the JSON form leaves files over 1 MB empty).
      accept: 'application/vnd.github.raw+json',
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) return null;
  try {
    return JSON.parse(await response.text()) as unknown;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const pr = Number(process.env.PR);
  const headRef = process.env.HEAD_REF ?? '';
  if (!Number.isInteger(pr) || pr <= 0 || !process.env.GITHUB_REPOSITORY || !process.env.GH_TOKEN) {
    throw new Error('PR, HEAD_REF, GITHUB_REPOSITORY and GH_TOKEN are required');
  }
  const commits = await github<Array<{ author: { login: string } | null; commit: { message: string } }>>(`/pulls/${pr}/commits?per_page=100`);
  const files = await github<Array<{ filename: string }>>(`/pulls/${pr}/files?per_page=100`);
  const request: PullRequest = {
    headRef,
    commits: commits.map((c) => ({ author: c.author?.login ?? null, message: c.commit.message })),
    files: files.map((f) => f.filename),
  };
  // The base branch as the event saw it: if it moved since Dependabot branched,
  // its own changes count too, and a person decides — the safe direction.
  const baseSha = process.env.BASE_SHA ?? '';
  const headSha = process.env.HEAD_SHA ?? '';
  const lockfiles = request.files.includes('package-lock.json') && baseSha && headSha
    ? { base: await jsonAt('package-lock.json', baseSha), head: await jsonAt('package-lock.json', headSha) }
    : null;
  const decision =
    commits.length >= 100 || files.length >= 100
      ? no('בקשת המיזוג גדולה מכדי להיות עדכון שגרתי.')
      : decideWithLockfile(request, lockfiles);

  console.info(decision.reason);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `merge=${decision.merge}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(pr, decision));
}

if (process.argv[1] && /dependabot-automerge\.ts$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
