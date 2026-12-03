/**
 * A fast first line of defence against committing a secret. Not a replacement
 * for a dedicated scanner — it is here so an obvious mistake fails CI in
 * seconds rather than living in the history forever.
 *
 * Every tracked text file is read — documentation and tests included, since a
 * real key pasted into an example or a fixture leaks exactly as far. A line
 * that holds a deliberate, fake value matching a pattern says so with
 * `secret-scan: allow` on the same line; nothing else is skipped but the
 * lockfile (integrity hashes) and this file's own patterns.
 */
import './lib/load-env';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'Google OAuth client secret', re: /GOCSPX-[A-Za-z0-9_-]{10,}/ },
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{35}/ },
  { name: 'AWS access key id', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'Private key block', re: /-----BEGIN ((RSA|EC|DSA|OPENSSH|ENCRYPTED|PGP) )?PRIVATE KEY( BLOCK)?-----/ },
  { name: 'JWT-looking token', re: /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'GitHub token', re: /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/ },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'Stripe live key', re: /\b(sk|rk)_live_[A-Za-z0-9]{16,}/ },
  { name: 'Resend API key', re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/ },
  
  { name: 'Database URL with a token', re: /libsql:\/\/[^\s"'`]+[?&]authToken=[A-Za-z0-9._-]{16,}/ },
  { name: 'Assigned secret literal', re: /(secret|token|password|passwd|api[_-]?key)["']?\s*[:=]\s*["'][A-Za-z0-9+/_-]{24,}["']/i },
  // `.env`, YAML and JSON lines that set a secret by name, quoted or not:
  // `S3_SECRET_ACCESS_KEY=…`, `CRON_SECRET: …`, `"EMAIL_API_KEY": "…"`.
  // A reference (`${{ secrets.X }}`, `$X`) is not a value and does not match.
  {
    name: 'Secret set in an environment line',
    re: /^\s*(?:export\s+)?["']?[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|ACCESS_KEY_ID|PRIVATE_KEY)["']?\s*[:=]\s*["']?[A-Za-z0-9+/=_.:-]{16,}/,
  },
];

/** Environment files that may be tracked: the documented template only. */
export function isForbiddenEnvFile(file: string): boolean {
  const name = file.split('/').pop() ?? '';
  return /^\.env(\..+)?$/.test(name) && name !== '.env.example';
}

const IGNORE = new Set(['package-lock.json', 'scripts/check-secrets.ts']);
const ALLOW = 'secret-scan: allow';

function tracked(): string[] {
  return execSync('git ls-files -z', { encoding: 'utf8' }).split('\0').filter(Boolean);
}

/** The findings in one file's text: `line: pattern name`, never the value. */
export function scanText(content: string): string[] {
  const findings: string[] = [];
  const lines = content.split('\n');
  lines.forEach((line, index) => {
    if (line.includes(ALLOW)) return;
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.re.test(line)) findings.push(`${index + 1}: ${pattern.name}`);
    }
  });
  return findings;
}

function main(): void {
  const findings: string[] = [];
  for (const file of tracked()) {
    if (isForbiddenEnvFile(file)) {
      findings.push(`${file}: קובץ סביבה שמנוהל ב-git (רק .env.example מותר)`);
      continue;
    }
    if (IGNORE.has(file)) continue;
    let content: string;
    try {
      const bytes = readFileSync(file);
      if (bytes.includes(0)) continue; // binary
      content = bytes.toString('utf8');
    } catch {
      continue; // a submodule or a file removed from the working tree
    }
    for (const finding of scanText(content)) findings.push(`${file}:${finding}`);
  }

  if (findings.length) {
    console.error('נמצאו סודות אפשריים בקבצים שמנוהלים ב-git:');
    for (const finding of findings) console.error(`  - ${finding}`);
    process.exit(1);
  }
  console.info('לא נמצאו סודות בקוד.');
}

if (process.argv[1] && /check-secrets\.ts$/.test(process.argv[1])) main();
