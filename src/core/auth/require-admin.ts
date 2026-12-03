import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSession } from './session';
import { isAuthorizedAdminEmail } from './policy';
import { isAdminPath } from './edge';
import type { Actor } from '@core/content/entries';
import { clientIpHash } from '@core/util/request';

/**
 * Gate for every admin screen — and it has to be called by the screen itself.
 *
 * The panel layout calls it too, but a layout is not a gate. When the browser
 * moves between two screens under the same layout, Next renders only the page
 * that changed: the layout's code does not run at all. A request carrying the
 * `RSC` and `Next-Router-State-Tree` headers that any visitor can write asks
 * for exactly that, and was answered with the inbox, the settings and the
 * system report — enquiries included — with no session at all. So every
 * `page.tsx` under `/admin` (the login page aside) awaits this before it reads
 * anything, `tests/boundaries.test.ts` fails the build when one does not, and
 * the API enforces the same rules independently on each request: the UI is
 * never the thing protecting an action.
 *
 * The session is read once per render however many segments ask.
 */
export interface AdminIdentity {
  email: string;
  sessionId: string;
  authMethod: 'google' | 'password';
  actor: Actor;
}

const sessionForRender = cache(getSession);

/**
 * The screen being asked for, so signing in leads back to it. The proxy sets
 * `x-pathname` on every request it forwards, overwriting whatever the caller
 * sent; the login routes check the value again before redirecting to it.
 */
async function requestedAdminPath(): Promise<string> {
  const pathname = (await headers()).get('x-pathname') ?? '';
  return isAdminPath(pathname) ? pathname : '/admin';
}

/**
 * `redirectTo` is where to come back to after signing in. Screens whose query
 * matters (a consent request, a device code) pass it; the rest are sent back to
 * the path that was asked for.
 */
export async function requireAdmin(redirectTo?: string): Promise<AdminIdentity> {
  const session = await sessionForRender();
  if (!session || !isAuthorizedAdminEmail(session.adminEmail)) {
    const back = redirectTo ?? (await requestedAdminPath());
    redirect(`/admin/login?redirectTo=${encodeURIComponent(back)}`);
  }
  return {
    email: session.adminEmail,
    sessionId: session.id,
    authMethod: session.authMethod,
    actor: { id: session.adminEmail, type: 'admin', ipHash: await clientIpHash() },
  };
}
