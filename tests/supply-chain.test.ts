import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { isForbiddenEnvFile, scanText } from '../scripts/check-secrets';

/**
 * The repository's own guards against shipping a secret or an unexpected
 * package. Values below are synthetic; each line that would match carries the
 * scanner's allow marker only where the scanner itself is not under test.
 */

// Built at run time so this file holds no literal the scanner would flag.
const hex = (n: number) => 'a1b2c3d4'.repeat(Math.ceil(n / 8)).slice(0, n);

describe('the secret scanner', () => {
  it('finds a secret set the way deployments set them, quoted or not', () => {
    for (const line of [
      `S3_SECRET_ACCESS_KEY=${hex(64)}`,
      `SESSION_SECRET="${hex(64)}"`,
      `export CRON_SECRET=${hex(40)}`,
      `      CONTENT_DB_WRITE_TOKEN: ${hex(40)}`,
      `  "EMAIL_API_KEY": "${hex(32)}",`,
      `S3_ACCESS_KEY_ID=${hex(32)}`,
    ]) {
      expect(scanText(line), line).not.toEqual([]);
    }
  });

  it('leaves references and empty templates alone', () => {
    for (const line of [
      'SESSION_SECRET=',
      'CONTENT_DB_WRITE_TOKEN: ${{ secrets.CONTENT_DB_WRITE_TOKEN }}',
      'GH_TOKEN: ${{ github.token }}',
      'S3_REGION=auto',
      `SESSION_SECRET=${hex(64)} # secret-scan: allow`,
    ]) {
      expect(scanText(line), line).toEqual([]);
    }
  });

  it('refuses every tracked environment file but the template', () => {
    expect(isForbiddenEnvFile('.env.example')).toBe(false);
    for (const file of ['.env', '.env.local', '.env.production', 'sub/.env.preview']) expect(isForbiddenEnvFile(file), file).toBe(true);
    expect(isForbiddenEnvFile('docs/env.md')).toBe(false);
    const tracked = execSync('git ls-files -z', { encoding: 'utf8' }).split('\0').filter(Boolean);
    expect(tracked.filter(isForbiddenEnvFile)).toEqual([]);
  });

  it('keeps environment files out of git by default', () => {
    for (const file of ['.env.production', '.env.preview', '.env.local', '.vercel/project.json']) {
      expect(() => execSync(`git check-ignore -q ${file}`), file).not.toThrow();
    }
    expect(() => execSync('git check-ignore -q .env.example')).toThrow();
  });
});

describe('the lockfile', () => {
  it('installs every package from the npm registry, with a sha512 integrity', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
      packages: Record<string, { resolved?: string; integrity?: string; link?: boolean }>;
    };
    const entries = Object.entries(lock.packages).filter(([key, entry]) => key !== '' && !entry.link);
    expect(entries.length).toBeGreaterThan(100);
    for (const [key, entry] of entries) {
      expect(entry.resolved, key).toMatch(/^https:\/\/registry\.npmjs\.org\//);
      expect(entry.integrity, key).toMatch(/^sha512-/);
    }
  });
});
