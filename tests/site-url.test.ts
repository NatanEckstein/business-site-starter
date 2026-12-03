import { describe, expect, it } from 'vitest';
import { env, resetEnvCache } from '@core/env';
import { configuredSiteUrl, resolveSiteUrl, DEFAULT_SITE_URL } from '@core/env/site-url';
import { redirectUri } from '@core/auth/google';
import { secureCookies } from '@core/auth/policy';
import { hstsPolicy } from '@core/security/csp';
import { envStatus } from '@core/util/health';

/**
 * SITE_URL on Vercel without setting it: the address Vercel gave the
 * deployment stands in, an explicit value always wins, and off Vercel nothing
 * changes. Every case names every variable involved, so a variable the runner
 * happens to have cannot decide a result.
 */

const NONE = {
  SITE_URL: undefined,
  VERCEL: undefined,
  VERCEL_ENV: undefined,
  VERCEL_URL: undefined,
  VERCEL_BRANCH_URL: undefined,
  VERCEL_PROJECT_PRODUCTION_URL: undefined,
} as const;

const PRODUCTION_HOST = 'acme-site.vercel.app';
const BRANCH_HOST = 'acme-site-git-preview-acme-team.vercel.app';
const DEPLOYMENT_HOST = 'acme-site-k3x9abc12-acme-team.vercel.app';

function vercel(environment: 'production' | 'preview' | 'development', extra: Record<string, string | undefined> = {}) {
  return {
    ...NONE,
    VERCEL: '1',
    VERCEL_ENV: environment,
    VERCEL_URL: DEPLOYMENT_HOST,
    VERCEL_BRANCH_URL: BRANCH_HOST,
    // Vercel sets this in preview deployments too.
    VERCEL_PROJECT_PRODUCTION_URL: PRODUCTION_HOST,
    ...extra,
  };
}

async function withEnv<T>(patch: Record<string, string | undefined>, run: () => Promise<T> | T): Promise<T> {
  const before: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(patch)) {
    before[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetEnvCache();
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetEnvCache();
  }
}

describe('resolveSiteUrl', () => {
  it('prefers an explicit SITE_URL over anything Vercel provides, and repairs a pasted value', () => {
    for (const environment of ['production', 'preview'] as const) {
      expect(resolveSiteUrl(vercel(environment, { SITE_URL: 'https://client.example.co.il' })))
        .toEqual({ url: 'https://client.example.co.il', source: 'explicit' });
    }
    expect(resolveSiteUrl({ ...NONE, SITE_URL: ' SITE_URL=https://client.example.co.il\n' }).url)
      .toBe('https://client.example.co.il');
    expect(resolveSiteUrl({ ...NONE, SITE_URL: '"https://client.example.co.il"' }).url)
      .toBe('https://client.example.co.il');
    // Blank is unset: Vercel's address applies.
    expect(resolveSiteUrl(vercel('production', { SITE_URL: '  ' })).source).toBe('vercel-production');
  });

  it('uses the project production domain in a production deployment', () => {
    expect(resolveSiteUrl(vercel('production'))).toEqual({ url: `https://${PRODUCTION_HOST}`, source: 'vercel-production' });
  });

  it('uses the fixed branch address in a preview, never the production domain', () => {
    expect(resolveSiteUrl(vercel('preview'))).toEqual({ url: `https://${BRANCH_HOST}`, source: 'vercel-branch' });
    // No branch address and no deployment address: nothing, not production.
    expect(resolveSiteUrl(vercel('preview', { VERCEL_BRANCH_URL: '', VERCEL_URL: '' })))
      .toEqual({ url: DEFAULT_SITE_URL, source: 'default' });
  });

  it('falls back to the deployment\'s own, temporary address only when the preview has no branch address', () => {
    expect(resolveSiteUrl(vercel('preview', { VERCEL_BRANCH_URL: '' })))
      .toEqual({ url: `https://${DEPLOYMENT_HOST}`, source: 'vercel-deployment' });
  });

  it('does not guess a production address from the preview variables', () => {
    expect(resolveSiteUrl(vercel('production', { VERCEL_PROJECT_PRODUCTION_URL: '' })))
      .toEqual({ url: DEFAULT_SITE_URL, source: 'default' });
  });

  it('changes nothing outside Vercel, or for a local `vercel dev`', () => {
    expect(resolveSiteUrl(NONE)).toEqual({ url: DEFAULT_SITE_URL, source: 'default' });
    // Variables copied by hand, without Vercel saying it exposed them.
    expect(resolveSiteUrl({ ...vercel('production'), VERCEL: undefined }).source).toBe('default');
    expect(resolveSiteUrl(vercel('development')).source).toBe('default');
    expect(configuredSiteUrl(NONE)).toBeUndefined();
  });

  it('takes a bare host name only, never something shaped into a different address', () => {
    for (const hostile of [
      'https://evil.example', 'evil.example/path', 'evil.example:8443', 'user@evil.example',
      'evil.example?x=1', 'evil .example', 'localhost', '-evil.example', `${'a'.repeat(64)}.example`,
    ]) {
      expect(resolveSiteUrl(vercel('production', { VERCEL_PROJECT_PRODUCTION_URL: hostile })).source, hostile).toBe('default');
    }
    expect(resolveSiteUrl(vercel('production', { VERCEL_PROJECT_PRODUCTION_URL: 'Acme-Site.Vercel.App' })).url)
      .toBe(`https://${PRODUCTION_HOST}`);
  });
});

describe('the environment with SITE_URL left to Vercel', () => {
  it('runs production on the production domain: canonical, Google redirect, cookies, HSTS', async () => {
    await withEnv({ ...vercel('production'), APP_ENV: 'production' }, () => {
      expect(env.SITE_URL).toBe(`https://${PRODUCTION_HOST}`);
      expect(env.siteUrlSource).toBe('vercel-production');
      expect(env.problems.filter((problem) => problem.name === 'SITE_URL')).toEqual([]);
      expect(redirectUri()).toBe(`https://${PRODUCTION_HOST}/api/auth/google/callback`);
      expect(secureCookies()).toBe(true);
      expect(hstsPolicy('production', configuredSiteUrl(process.env))).toBe('preload');
    });
  });

  it('runs a preview on its branch address, over https, with Secure cookies and HSTS', async () => {
    await withEnv({ ...vercel('preview'), APP_ENV: 'preview' }, () => {
      expect(env.SITE_URL).toBe(`https://${BRANCH_HOST}`);
      expect(env.siteUrlSource).toBe('vercel-branch');
      expect(env.problems.filter((problem) => problem.name === 'SITE_URL')).toEqual([]);
      expect(secureCookies()).toBe(true);
      expect(hstsPolicy('preview', configuredSiteUrl(process.env))).toBe('on');
    });
  });

  it('says so when a preview runs on a temporary deployment address', async () => {
    await withEnv({ ...vercel('preview', { VERCEL_BRANCH_URL: '' }), APP_ENV: 'preview' }, () => {
      expect(env.SITE_URL).toBe(`https://${DEPLOYMENT_HOST}`);
      const problem = env.problems.find((item) => item.name === 'SITE_URL');
      expect(problem?.level).toBe('warning');
      expect(problem?.message).toContain('משתנה בכל פריסה');
    });
  });

  it('keeps an explicit SITE_URL, so a custom domain is never replaced by the vercel.app one', async () => {
    await withEnv({ ...vercel('production'), APP_ENV: 'production', SITE_URL: 'https://client.example.co.il' }, () => {
      expect(env.SITE_URL).toBe('https://client.example.co.il');
      expect(env.siteUrlSource).toBe('explicit');
      expect(redirectUri()).toBe('https://client.example.co.il/api/auth/google/callback');
    });
  });

  it('still refuses a production deployment with no address at all, outside Vercel', async () => {
    await withEnv({ ...NONE, APP_ENV: 'production' }, () => {
      expect(env.SITE_URL).toBe(DEFAULT_SITE_URL);
      const problem = env.problems.find((item) => item.name === 'SITE_URL');
      expect(problem?.level).toBe('error');
      expect(problem?.message).toContain('לא הוגדר SITE_URL');
    });
  });

  it('shows in the System screen where the address came from, instead of calling it missing', async () => {
    await withEnv({ ...vercel('production'), APP_ENV: 'production' }, () => {
      const row = envStatus().find((item) => item.name === 'SITE_URL');
      expect(row?.status).toBe('ok');
      expect(row?.detail).toContain('כתובת ה-Production של הפרויקט ב-Vercel');
      expect(row?.detail).toContain(PRODUCTION_HOST);
    });
    await withEnv({ ...NONE, APP_ENV: 'production' }, () => {
      expect(envStatus().find((item) => item.name === 'SITE_URL')?.status).toBe('missing');
    });
  });
});
