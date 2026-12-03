import 'server-only';
import type { NextRequest } from 'next/server';
import { getSession } from '@core/auth/session';
import { isAuthorizedAdminEmail } from '@core/auth/policy';
import { ALL_SCOPES, hasScope, type Scope } from './scopes';
import { clientIpHash, requestId } from '@core/util/request';
import { recordSecurityEvent } from '@core/security/events';
import { isSameOrigin, verifyCsrfToken, CSRF_HEADER } from '@core/security/csrf';
import type { Actor } from '@core/content/entries';

/**
 * Who is calling, and what may they do?
 *
 * The admin API has one kind of caller: a signed-in admin, identified by a
 * session cookie. Because a cookie is sent automatically by the browser, a
 * mutating call must also pass the same-origin check and carry a CSRF token.
 */

export interface AdminContext {
  actorType: 'admin';
  actorId: string;
  email: string | null;
  scopes: Scope[];
  ipHash: string | null;
  requestId: string;
  hasScope(scope: Scope): boolean;
  actor(): Actor;
}

export type AuthOutcome =
  | { ok: true; ctx: AdminContext }
  | { ok: false; status: number; code: string; message: string };

function makeContext(base: Omit<AdminContext, 'hasScope' | 'actor'>): AdminContext {
  return {
    ...base,
    hasScope(scope) {
      // Through the hierarchy: a token holding `content:write` may create.
      return hasScope(this.scopes, scope);
    },
    actor() {
      return { id: this.actorId, type: this.actorType, ipHash: this.ipHash };
    },
  };
}

export async function resolveAdminContext(req: NextRequest): Promise<AuthOutcome> {
  const ipHash = await clientIpHash();
  const reqId = await requestId();
  const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

  // A browser marks a request another site's page made it send – with the
  // admin's cookie attached when that page is on a neighbouring subdomain of
  // the same site, since the cookie is SameSite=Lax. Such a GET cannot read
  // the answer, but it can start an export, use up the limit and fill the
  // audit log. The admin API answers only its own origin's requests
  // (`same-origin`) and a typed address (`none`).
  const fetchSite = req.headers.get('sec-fetch-site');
  if (fetchSite === 'same-site' || fetchSite === 'cross-site') {
    await recordSecurityEvent('api.cross_site', req.nextUrl.pathname, ipHash);
    return { ok: false, status: 403, code: 'cross_origin', message: 'בקשה ממקור לא מורשה.' };
  }

  const session = await getSession();
  if (!session) return { ok: false, status: 401, code: 'unauthorized', message: 'נדרשת התחברות.' };
  if (!isAuthorizedAdminEmail(session.adminEmail)) {
    await recordSecurityEvent('api.email_not_allowed', session.adminEmail, ipHash);
    return { ok: false, status: 403, code: 'forbidden', message: 'החשבון אינו מורשה לניהול.' };
  }

  if (mutating) {
    if (!(await isSameOrigin())) {
      await recordSecurityEvent('api.cross_origin_write', req.nextUrl.pathname, ipHash);
      return { ok: false, status: 403, code: 'cross_origin', message: 'בקשה ממקור לא מורשה.' };
    }
    const token = req.headers.get(CSRF_HEADER);
    if (!verifyCsrfToken(token, session.id)) {
      await recordSecurityEvent('api.csrf_failed', req.nextUrl.pathname, ipHash);
      return { ok: false, status: 403, code: 'csrf_failed', message: 'אימות הבקשה נכשל. רענן את הדף ונסה שוב.' };
    }
  }

  return {
    ok: true,
    ctx: makeContext({
      actorType: 'admin', actorId: session.adminEmail, email: session.adminEmail, scopes: ALL_SCOPES,
      ipHash, requestId: reqId,
    }),
  };
}
