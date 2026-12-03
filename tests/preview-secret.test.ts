import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDecipheriv, createHmac, hkdfSync } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { diagnoseEnvironment, env, resetEnvCache } from '@core/env';
import { hashIp } from '@core/security/crypto';
import { verifyFormToken } from '@core/forms/service';
import { sealFormResult } from '@core/forms/result';

/**
 * A preview deployment (APP_ENV=preview, publicly reachable, e.g. a
 * Vercel preview URL) that never set SESSION_SECRET would run on the
 * development default published in this repository.
 *
 * Secure behaviour: the process refuses to start (or, at the very least, the
 * deployment preflight reports an error). If it does start, everything below
 * is computed from the PUBLIC default alone — without calling the
 * application's own signing code — to show what an outsider can do.
 */

const PUBLISHED_DEFAULT = 'development-only-session-secret-change-me!!'; // secret-scan: allow — the repository's published dev default
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const name of ['APP_ENV', 'SESSION_SECRET', 'SITE_URL']) saved[name] = process.env[name];
  process.env.APP_ENV = 'preview';
  delete process.env.SESSION_SECRET;
  process.env.SITE_URL = 'https://my-site-git-feature.vercel.app';
  resetEnvCache();
});

afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  resetEnvCache();
});

/** Whether the application starts at all under this environment. */
function starts(): boolean {
  resetEnvCache();
  try {
    void env.SESSION_SECRET;
    return true;
  } catch {
    return false;
  }
}

describe('preview deployment with the published development secret', () => {
  it('is refused: the process does not start, or the preflight reports an error', () => {
    const started = starts();
    const problems = diagnoseEnvironment().problems;
    expect(!started || problems.some((p) => p.name === 'SESSION_SECRET' && p.level === 'error')).toBe(true);
  });

  it('gives an outsider nothing: no forged render token, no reversible IP hash, no readable sealed cookie', () => {
    if (!starts()) return; // refused to start: nothing to attack
    expect(env.SESSION_SECRET).toBe(PUBLISHED_DEFAULT);

    // 1. A form token, back-dated so it is never "too fast".
    const signKey = Buffer.from(hkdfSync('sha256', Buffer.from(PUBLISHED_DEFAULT), Buffer.alloc(0), Buffer.from('sign:form-token'), 32));
    const ts = (Date.now() - 60_000).toString(36);
    const forged = `${ts}.${createHmac('sha256', signKey).update(`contact:${ts}`).digest('base64url')}`;
    const forgedOk = verifyFormToken(forged, 'contact', 3).ok;

    // 2. The stored ipHash is HMAC(defaultSecret, /24): 2^24 guesses recover the network.
    const ipReversible = createHmac('sha256', PUBLISHED_DEFAULT).update('198.51.100').digest('hex').slice(0, 32) === hashIp('198.51.100.23');

    // 3. A visitor's sealed no-JS outcome (name, phone, message) opened with the public key.
    const sealed = sealFormResult('contact', '/contact', { status: 'invalid', message: 'x', errors: {}, values: { name: 'דנה', phone: '050-7654321' } });
    const [, iv, tag, data] = sealed.split('.');
    let opened = '';
    try {
      const sealKey = Buffer.from(hkdfSync('sha256', Buffer.from(PUBLISHED_DEFAULT), Buffer.alloc(0), Buffer.from('seal:form-result'), 32));
      const decipher = createDecipheriv('aes-256-gcm', sealKey, Buffer.from(iv!, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag!, 'base64url'));
      opened = inflateRawSync(Buffer.concat([decipher.update(Buffer.from(data!, 'base64url')), decipher.final()])).toString('utf8');
    } catch { /* not openable */ }

    expect(forgedOk).toBe(false);
    expect(ipReversible).toBe(false);
    expect(opened).toBe('');
  });
});
