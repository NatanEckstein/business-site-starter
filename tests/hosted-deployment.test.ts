import { execFileSync } from 'node:child_process';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { diagnoseEnvironment, env, resetEnvCache } from '@core/env';
import { readAppEnv } from '@core/env/sanitize';
import { ensureSchemas } from '@core/db/client';
import { rateLimit } from '@core/security/rate-limit';
import { newId } from '@core/security/crypto';

/**
 * A DEPLOYMENT ON THE INTERNET NEVER RUNS ON A DEVELOPER'S SETTINGS.
 *
 * Every security decision reads APP_ENV, and two switches exist only for
 * automated tests. A value copied to the wrong place used to be enough to
 * turn a live site into a development machine:
 *
 *   - `APP_ENV=development` pasted from `.env.example` into a Vercel
 *     production deployment passed the build with one warning, and the live
 *     site then accepted a password, ran on the published development
 *     SESSION_SECRET, and honoured DISABLE_RATE_LIMIT;
 *   - a Vercel preview — the environment with password sign-in — honoured
 *     DISABLE_RATE_LIMIT and QA_FIXTURES copied from CI's settings, silently.
 *
 * The rules now: where Vercel says a deployment is preview or production,
 * APP_ENV must agree (an error fails the build), the development secret is
 * refused, and the test switches are honoured only on a developer's computer
 * or a loopback CI run.
 */

const SECRET = 'a-real-secret-for-this-test-that-is-long-enough-123'; // secret-scan: allow — fake value for tests
const PUBLISHED_DEFAULT = 'development-only-session-secret-change-me!!'; // secret-scan: allow — the repository's published dev default

async function withEnv(values: Record<string, string | undefined>, run: () => void | Promise<void>): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetEnvCache();
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetEnvCache();
  }
}

function problem(name: string) {
  return diagnoseEnvironment().problems.find((item) => item.name === name);
}

beforeAll(async () => {
  await ensureSchemas();
});

describe('APP_ENV against what Vercel says the deployment is', () => {
  it('fails the deployment check when Vercel production does not run as production', async () => {
    for (const appEnv of ['development', 'preview']) {
      await withEnv({ VERCEL_ENV: 'production', APP_ENV: appEnv, SESSION_SECRET: SECRET }, () => {
        expect(problem('APP_ENV')?.level, `VERCEL_ENV=production, APP_ENV=${appEnv}`).toBe('error');
      });
    }
  });

  it('fails the deployment check when a Vercel preview runs as production or as development', async () => {
    await withEnv({ VERCEL_ENV: 'preview', APP_ENV: 'production', SESSION_SECRET: SECRET }, () => {
      expect(problem('APP_ENV')?.level).toBe('error');
    });
    await withEnv({ VERCEL_ENV: 'preview', APP_ENV: 'development', SESSION_SECRET: SECRET }, () => {
      expect(problem('APP_ENV')?.level).toBe('error');
    });
  });

  it('is satisfied when the two agree, and says nothing on a developer\'s `vercel dev`', async () => {
    await withEnv({ VERCEL_ENV: 'preview', APP_ENV: 'preview', SESSION_SECRET: SECRET }, () => {
      expect(problem('APP_ENV')).toBeUndefined();
    });
    await withEnv({ VERCEL_ENV: 'development', APP_ENV: 'development', SESSION_SECRET: undefined }, () => {
      expect(problem('APP_ENV')).toBeUndefined();
      expect(env.SESSION_SECRET).toBe(PUBLISHED_DEFAULT);
    });
  });

  it('refuses the published development secret on a hosted deployment, whatever APP_ENV says', async () => {
    for (const vercelEnv of ['production', 'preview']) {
      await withEnv({ VERCEL_ENV: vercelEnv, APP_ENV: 'development', SESSION_SECRET: undefined }, () => {
        expect(() => env.SESSION_SECRET, `VERCEL_ENV=${vercelEnv}`).toThrow(/SESSION_SECRET/);
        expect(problem('SESSION_SECRET')?.level).toBe('error');
      });
    }
  });
});

describe('the test-only switches', () => {
  it('are honoured on a developer\'s computer and in a loopback CI run', async () => {
    await withEnv({ APP_ENV: 'development', DISABLE_RATE_LIMIT: 'true', QA_FIXTURES: 'on' }, () => {
      expect(env.DISABLE_RATE_LIMIT).toBe(true);
      expect(env.qaFixtures).toBe(true);
    });
    // CI's browser journeys: a preview build at 127.0.0.1.
    await withEnv({ APP_ENV: 'preview', SITE_URL: 'http://127.0.0.1:3000', SESSION_SECRET: SECRET, DISABLE_RATE_LIMIT: 'true', QA_FIXTURES: 'on' }, () => {
      expect(env.DISABLE_RATE_LIMIT).toBe(true);
      expect(env.qaFixtures).toBe(true);
    });
  });

  it('are ignored, and said to be, on a preview a visitor can reach', async () => {
    const cases: Array<Record<string, string | undefined>> = [
      { APP_ENV: 'preview', SITE_URL: 'https://shop-git-preview.vercel.app', VERCEL_ENV: undefined },
      { APP_ENV: 'preview', SITE_URL: 'http://127.0.0.1:3000', VERCEL_ENV: 'preview' },
    ];
    for (const values of cases) {
      await withEnv({ ...values, SESSION_SECRET: SECRET, DISABLE_RATE_LIMIT: 'true', QA_FIXTURES: 'on' }, () => {
        expect(env.DISABLE_RATE_LIMIT, JSON.stringify(values)).toBe(false);
        expect(env.qaFixtures, JSON.stringify(values)).toBe(false);
        expect(env.problems.find((item) => item.name === 'DISABLE_RATE_LIMIT')?.level).toBe('warning');
        expect(env.problems.find((item) => item.name === 'QA_FIXTURES')?.level).toBe('warning');
      });
    }
  });

  it('cannot switch off the brute-force limit on such a preview', async () => {
    await withEnv({ APP_ENV: 'preview', SITE_URL: 'https://shop-git-preview.vercel.app', SESSION_SECRET: SECRET, DISABLE_RATE_LIMIT: 'true' }, async () => {
      const key = `hosted-test:${newId()}`;
      const outcomes: boolean[] = [];
      for (let attempt = 0; attempt < 4; attempt += 1) outcomes.push((await rateLimit({ key, limit: 2, windowMs: 60_000, blockMs: 60_000 })).ok);
      expect(outcomes).toEqual([true, true, false, false]);
    });
  });
});

describe('addresses that carry a credential', () => {
  it('must be encrypted in production', async () => {
    const cases = {
      CONTENT_DB_URL: 'http://db.example.com',
      ADMIN_DB_URL: 'ws://db.example.com',
      EMAIL_API_URL: 'http://mail.example.com/emails',
      S3_ENDPOINT: 'http://s3.example.com',
    };
    for (const [name, value] of Object.entries(cases)) {
      await withEnv({ APP_ENV: 'production', SESSION_SECRET: SECRET, [name]: value }, () => {
        expect(problem(name)?.level, name).toBe('error');
      });
    }
  });

  it('may stay on this machine, and are fine over TLS', async () => {
    await withEnv({ APP_ENV: 'production', SESSION_SECRET: SECRET, CONTENT_DB_URL: 'http://127.0.0.1:8080', ADMIN_DB_URL: 'libsql://admin.example.com', EMAIL_API_URL: 'https://api.resend.com/emails', S3_ENDPOINT: 'https://acc.r2.cloudflarestorage.com' }, () => {
      for (const name of ['CONTENT_DB_URL', 'ADMIN_DB_URL', 'EMAIL_API_URL', 'S3_ENDPOINT']) {
        expect(diagnoseEnvironment().problems.some((item) => item.name === name && /מוצפנת/.test(item.message)), name).toBe(false);
      }
    });
  });
});

describe('APP_ENV is read one way everywhere', () => {
  it('repairs a pasted value and treats a blank one in a production runtime as production', () => {
    expect(readAppEnv({ APP_ENV: 'production\n' })).toBe('production');
    expect(readAppEnv({ APP_ENV: '"production"' })).toBe('production');
    expect(readAppEnv({ APP_ENV: 'APP_ENV=production' })).toBe('production');
    expect(readAppEnv({ APP_ENV: '  ', NODE_ENV: 'production' })).toBe('production');
    expect(readAppEnv({ NODE_ENV: 'production' })).toBe('production');
    expect(readAppEnv({ NODE_ENV: 'development' })).toBe('development');
    expect(readAppEnv({ APP_ENV: 'preview', NODE_ENV: 'production' })).toBe('preview');
  });

  it('is how the edge proxy reads it', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/proxy.ts', 'utf8');
    expect(source).toMatch(/readAppEnv\(process\.env\)/);
    expect(source).not.toMatch(/process\.env\.APP_ENV/);
  });
});

/**
 * DEPLOY.md suggests sourcing the production secrets file and running the
 * deployment check before deploying. On a developer's computer `.env.local`
 * used to fill in whatever that file lacked — the local SESSION_SECRET, admin
 * list and development SITE_URL — so the verdict was wrong both ways.
 */
describe('the deployment check, run with a production secrets file', () => {
  function check(shell: Record<string, string>, localFile: string): { code: number; output: string } {
    const dir = mkdtempSync(path.join(tmpdir(), 'env-check-'));
    for (const name of ['node_modules', 'src', 'scripts', 'tsconfig.json', 'package.json']) {
      symlinkSync(path.join(process.cwd(), name), path.join(dir, name));
    }
    writeFileSync(path.join(dir, '.env.local'), localFile);
    try {
      const output = execFileSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', 'scripts/env-check.ts', '--deploy'], {
        cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '', NODE_ENV: 'production', ...shell },
      });
      return { code: 0, output };
    } catch (error) {
      const failure = error as { status: number; stdout: string; stderr: string };
      return { code: failure.status, output: `${failure.stdout}${failure.stderr}` };
    }
  }

  const LOCAL = [
    'APP_ENV=development', `SESSION_SECRET=${'l'.repeat(64)}`, 'ADMIN_EMAILS=dev@example.com', 'SITE_URL=http://localhost:3000',
  ].join('\n');
  const PRODUCTION = {
    APP_ENV: 'production', SITE_URL: 'https://client.example.co.il', SESSION_SECRET: 'p'.repeat(40), CRON_SECRET: 'c'.repeat(40),
    CONTENT_DB_URL: 'libsql://public.example.test', CONTENT_DB_READ_TOKEN: 'r', CONTENT_DB_WRITE_TOKEN: 'w',
    ADMIN_DB_URL: 'libsql://admin.example.test', ADMIN_DB_AUTH_TOKEN: 'a',
    GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', S3_ENDPOINT: 'https://s3.example.test', S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's', S3_PUBLIC_BUCKET: 'b', S3_PUBLIC_BASE_URL: 'https://cdn.example.test',
  };

  it('judges the file, not this computer: a value only .env.local has is still missing', () => {
    const result = check(PRODUCTION, LOCAL);
    expect(result.code).toBe(1);
    expect(result.output).toMatch(/✗ ADMIN_EMAILS/);
  });

  it('passes once the file itself is complete', () => {
    const result = check({ ...PRODUCTION, ADMIN_EMAILS: 'owner@example.com' }, LOCAL);
    expect(result.output).not.toMatch(/✗/);
    expect(result.code).toBe(0);
  });

  it('leaves a local build alone: APP_ENV=development from .env.local is still a development check', () => {
    const result = check({}, LOCAL);
    expect(result.code).toBe(0);
    expect(result.output).toContain('APP_ENV=development');
  });
});
