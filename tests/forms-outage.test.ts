import { beforeAll, describe, expect, it, vi } from 'vitest';
import { setRequestContext } from './helpers/route-harness';
import { NextRequest } from 'next/server';
import { ensureSchemas } from '@core/db/client';
import { formResultCookieName, openFormResult } from '@core/forms/result';
import { issueFormToken } from '@core/forms/service';

import * as formRoute from '../src/app/api/forms/[key]/route';

/**
 * The admin database is unavailable while a visitor sends a form.
 *
 * Simulated by making `ensureAdminSchema()` throw from the Nth call on, the
 * way a libSQL/Turso outage surfaces (every query path calls it first).
 * Asserts the correct behaviour: a clear Hebrew failure the visitor can act
 * on — JSON 500 with the message, or the 303 back to the form with the
 * "failed" outcome and what they typed — never an unhandled exception.
 */

const outage = vi.hoisted(() => ({ failFromCall: Number.POSITIVE_INFINITY, calls: 0 }));

vi.mock('@core/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('@core/db/client')>();
  return {
    ...real,
    ensureAdminSchema: async () => {
      outage.calls += 1;
      if (outage.calls >= outage.failFromCall) throw new Error('SQLITE_IOERR: simulated admin database outage');
      return real.ensureAdminSchema();
    },
  };
});

const BASE = 'https://test.example.com';
const FAILED = 'לא הצלחנו לשמור את הפנייה. נסה שוב, או צור קשר בטלפון.';

function post(body: BodyInit, contentType: string, accept: string): Promise<Response> {
  const headers: Record<string, string> = {
    host: 'test.example.com', origin: BASE, 'x-forwarded-for': `203.0.113.${Math.floor(Math.random() * 250)}`,
    'content-type': contentType, accept,
  };
  setRequestContext({ headers });
  const request = new NextRequest(`${BASE}/api/forms/contact`, { method: 'POST', headers, body });
  return formRoute.POST(request as never, { params: Promise.resolve({ key: 'contact' }) } as never);
}

const values = (name: string) => ({ name, phone: '050-1234567', message: 'בדיקת תקלה' });
const token = () => issueFormToken('contact', Date.now() - 10_000);

function startOutage(fromCall: number) {
  outage.calls = 0;
  outage.failFromCall = fromCall;
}

beforeAll(async () => {
  await ensureSchemas();
});

describe('admin database down during a submission', () => {
  it('JSON: answers 500 with the Hebrew message when the database is down from the first query', async () => {
    startOutage(1);
    try {
      const outcome = await post(JSON.stringify({ values: values('outage-json'), meta: { formToken: token(), consentRequired: true } }), 'application/json', 'application/json')
        .then(async (response) => ({ status: response.status, body: await response.text() }), (error: Error) => ({ status: -1, body: `THREW: ${error.message}` }));
      expect(outcome.status).toBe(500);
      expect(outcome.body).toContain(FAILED);
      expect(outcome.body).not.toMatch(/SQLITE|stack|at\s+\w+\s+\(/);
    } finally {
      startOutage(Number.POSITIVE_INFINITY);
    }
  });

  it('no-JS: sends the browser back to the form with "failed" and what was typed', async () => {
    startOutage(1);
    try {
      const form = new URLSearchParams([...Object.entries(values('outage-page')), ['consent', 'yes'], ['_token', token()], ['_return', '/contact']]);
      const outcome = await post(form, 'application/x-www-form-urlencoded', 'text/html')
        .then((response) => ({ status: response.status, response }), (error: Error) => ({ status: -1, response: null as Response | null, error: error.message }));
      expect(outcome.status).toBe(303);
      const cookie = outcome.response!.headers.getSetCookie().find((line) => line.startsWith(`${formResultCookieName('contact')}=`))!;
      const result = openFormResult(decodeURIComponent(cookie.split('=')[1]!.split(';')[0]!), 'contact', '/contact');
      expect(result).toMatchObject({ status: 'failed', message: FAILED, values: { name: 'outage-page' } });
    } finally {
      startOutage(Number.POSITIVE_INFINITY);
    }
  });

  it('holds: a database failure after the rate limit is answered with the Hebrew message, not a fake success', async () => {
    startOutage(2); // the per-post limit works; the submission's own queries fail
    try {
      const response = await post(JSON.stringify({ values: values('outage-late'), meta: { formToken: token(), consentRequired: true } }), 'application/json', 'application/json');
      expect(response.status).toBe(500);
      const body = await response.json() as { ok: boolean; message: string };
      expect(body).toEqual({ ok: false, message: FAILED });
    } finally {
      startOutage(Number.POSITIVE_INFINITY);
    }
  });
});
