'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AdminDocumentGuard, SESSION_ENDPOINT } from './SessionGuards';

/**
 * Admin client context: the CSRF token every write needs, a small toast queue
 * so an action's result is always visible without a page reload, and the
 * unsaved-changes guard shared by every editing screen.
 *
 * It also keeps the screen honest about the session behind it. A session can
 * end while a screen is open — the idle timeout, a sign-out in another tab, a
 * revocation — and the screen cannot know until it asks. So a refused write
 * says so plainly and stays on screen until the person has signed in again, the
 * work on the screen is never thrown away for it, and the CSRF token, which is
 * bound to the session that issued it, is fetched again once a new one exists.
 */

interface AdminContextValue {
  csrfToken: string;
  email: string;
  siteUrl: string;
  toast(message: string, tone?: ToastTone): void;
  request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>>;
  /** Register a screen's "do I have unsaved work?" check. Returns an unregister. */
  registerUnsaved(check: () => boolean): () => void;
}

type ToastTone = 'success' | 'error' | 'info';

export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; details?: Record<string, string> };
}

const Ctx = createContext<AdminContextValue | null>(null);

/** A tab coming back into view checks at most this often. */
const SESSION_CHECK_INTERVAL_MS = 30_000;

/**
 * What to say when a response carries no JSON error of its own — a hosting
 * platform's own page (Vercel answers an oversized body with plain text), a
 * gateway timeout, a proxy in between. Before this, every one of them was
 * reported as "no connection to the server", or, for an upload, not at all.
 */
function statusError(status: number): { code: string; message: string } {
  if (status === 401) return { code: 'unauthorized', message: 'ההתחברות הסתיימה. היכנס שוב כדי להמשיך.' };
  if (status === 403) return { code: 'forbidden', message: 'אין הרשאה לפעולה הזו.' };
  if (status === 404) return { code: 'not_found', message: 'הפריט לא נמצא. ייתכן שנמחק.' };
  if (status === 413) return { code: 'payload_too_large', message: 'הקובץ או התוכן גדולים מדי לשליחה לשרת. נסה קובץ קטן יותר.' };
  if (status === 429) return { code: 'rate_limited', message: 'יותר מדי פעולות ברצף. המתן רגע ונסה שוב.' };
  if (status >= 500) return { code: 'server_error', message: 'אירעה תקלה בשרת. נסה שוב בעוד רגע.' };
  return { code: 'error', message: 'הפעולה נכשלה.' };
}

interface SessionCheck { state: 'active'; email: string; csrfToken: string }
type SessionState = SessionCheck | { state: 'ended' } | { state: 'unknown' };

async function checkSession(): Promise<SessionState> {
  try {
    const response = await fetch(SESSION_ENDPOINT, { cache: 'no-store', credentials: 'same-origin' });
    if (response.status === 401) return { state: 'ended' };
    if (!response.ok) return { state: 'unknown' };
    const body = (await response.json()) as { email?: string; csrfToken?: string };
    return body.email && body.csrfToken ? { state: 'active', email: body.email, csrfToken: body.csrfToken } : { state: 'unknown' };
  } catch {
    return { state: 'unknown' };
  }
}

export function useAdmin(): AdminContextValue {
  const value = useContext(Ctx);
  if (!value) throw new Error('useAdmin must be used inside AdminProvider');
  return value;
}

export const UNSAVED_WARNING =
  'יש במסך הזה שינויים שלא נשמרו. אם תעבור לדף אחר הם יאבדו. לעבור בכל זאת?';

/**
 * Warn before leaving a screen with unsaved work — both when the browser is
 * about to unload and when an admin link would navigate away inside the app,
 * which is the case a `beforeunload` listener alone never catches.
 */
export function useUnsavedChanges(dirty: boolean): void {
  const { registerUnsaved } = useAdmin();
  const dirtyRef = useRef(dirty);

  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  useEffect(() => registerUnsaved(() => dirtyRef.current), [registerUnsaved]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
}

export function AdminProvider({ csrfToken, email, siteUrl, children }: {
  csrfToken: string; email: string; siteUrl: string; children: ReactNode;
}) {
  const [toasts, setToasts] = useState<Array<{ id: number; message: string; tone: ToastTone }>>([]);
  const unsavedChecks = useRef<Set<() => boolean>>(new Set());
  const [token, setToken] = useState(csrfToken);
  // A re-rendered layout (`router.refresh()`) hands down a fresh token.
  const [issued, setIssued] = useState(csrfToken);
  if (issued !== csrfToken) {
    setIssued(csrfToken);
    setToken(csrfToken);
  }
  // Why the screen can no longer act: the session ended, or another account
  // signed in on this browser since the screen was opened.
  const [sessionProblem, setSessionProblem] = useState<'ended' | 'switched' | null>(null);
  const lastCheck = useRef(0);

  const hasUnsaved = useCallback(() => [...unsavedChecks.current].some((check) => check()), []);

  /**
   * Ask the server, and act on the answer: a live session of the same person
   * renews the token and clears any warning; anything else leaves the screen
   * with nothing it can do, so it goes to the login screen — unless there is
   * unsaved work on it, which stays, with the warning.
   */
  const reconcileSession = useCallback(async (): Promise<SessionState> => {
    lastCheck.current = Date.now();
    const result = await checkSession();
    if (result.state === 'active' && result.email === email) {
      setToken(result.csrfToken);
      setSessionProblem(null);
    } else if (result.state !== 'unknown') {
      const problem = result.state === 'ended' ? 'ended' : 'switched';
      if (hasUnsaved()) setSessionProblem(problem);
      else if (problem === 'switched') window.location.reload();
      else window.location.replace(`/admin/login?redirectTo=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
    return result;
  }, [email, hasUnsaved]);

  // Coming back to a tab is when a session that ended elsewhere matters.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastCheck.current < SESSION_CHECK_INTERVAL_MS) return;
      void reconcileSession();
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reconcileSession]);

  const registerUnsaved = useCallback((check: () => boolean) => {
    unsavedChecks.current.add(check);
    return () => { unsavedChecks.current.delete(check); };
  }, []);

  // One capturing listener guards every in-app link — sidebar, breadcrumb or
  // action — so no editing screen has to remember to protect its own links.
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      let url: URL;
      try { url = new URL(anchor.href, window.location.href); } catch { return; }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (![...unsavedChecks.current].some((check) => check())) return;
      if (!window.confirm(UNSAVED_WARNING)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  const toast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, tone }]);
    setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), 5000);
  }, []);

  const request = useCallback(
    async function request<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
      const method = (init.method ?? 'GET').toUpperCase();
      const mutating = !['GET', 'HEAD'].includes(method);
      const send = async (csrf: string): Promise<ApiResult<T> & { status?: number }> => {
        const headers = new Headers(init.headers);
        if (mutating) headers.set('x-csrf-token', csrf);
        if (init.body && typeof init.body === 'string' && !headers.has('content-type')) {
          headers.set('content-type', 'application/json');
        }
        let response: Response;
        try {
          response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
        } catch {
          return { ok: false, error: { code: 'network', message: 'אין חיבור לשרת. בדוק את החיבור ונסה שוב.' } };
        }
        if (response.status === 204) return { ok: true, status: 204 };
        const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        if (!response.ok) {
          const own = body?.error as ApiResult<T>['error'] | undefined;
          return { ok: false, status: response.status, error: own?.message ? own : statusError(response.status) };
        }
        return body ? { ok: true, status: response.status, data: body as T } : { ok: false, status: response.status, error: statusError(500) };
      };

      let result = await send(token);
      // A token from before the person signed in again: fetch the current one
      // and try once more. Anything else is answered as it came.
      if (!result.ok && result.error?.code === 'csrf_failed' && mutating) {
        const session = await reconcileSession();
        if (session.state === 'active' && session.email === email) result = await send(session.csrfToken);
      }
      if (!result.ok && result.status === 401) {
        if (hasUnsaved()) setSessionProblem('ended');
        else void reconcileSession();
      }
      return { ok: result.ok, data: result.data, error: result.error };
    },
    [token, email, hasUnsaved, reconcileSession],
  );

  const value = useMemo(
    () => ({ csrfToken: token, email, siteUrl, toast, request, registerUnsaved }),
    [token, email, siteUrl, toast, request, registerUnsaved],
  );

  return (
    <Ctx.Provider value={value}>
      <AdminDocumentGuard />
      {sessionProblem ? (
        <div role="alert" className="sticky top-0 z-40 border-b border-danger/40 bg-danger/10 px-4 py-3 text-sm text-ink">
          <p className="font-semibold text-danger">
            {sessionProblem === 'ended'
              ? 'ההתחברות הסתיימה, ולכן הפעולה האחרונה לא בוצעה.'
              : 'בדפדפן הזה נכנס בינתיים חשבון אחר, ולכן המסך הזה אינו יכול לשמור.'}
          </p>
          <p className="mt-1 leading-relaxed">
            מה שכתבת במסך הזה עדיין כאן. היכנס שוב בלשונית חדשה, חזור ללשונית הזו ולחץ שוב על הפעולה.{' '}
            <a href="/admin/login" target="_blank" rel="noopener" className="font-bold text-brand-800 underline underline-offset-2">
              כניסה בלשונית חדשה
            </a>
          </p>
        </div>
      ) : null}
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 start-4 z-50 flex flex-col gap-2">
        {toasts.map((item) => (
          <div
            key={item.id}
            className={`pointer-events-auto rounded-lg px-4 py-3 text-sm font-medium shadow-lg ${
              item.tone === 'success' ? 'bg-success text-white'
                : item.tone === 'error' ? 'bg-danger text-white'
                  : 'bg-ink text-white'
            }`}
          >
            {item.message}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
