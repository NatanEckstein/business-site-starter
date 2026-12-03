'use client';

import { useEffect } from 'react';

/**
 * WHAT THE BROWSER KEEPS AFTER SIGNING OUT.
 *
 * The server refuses every admin page and API call once a session ends, but a
 * browser can show a page without asking the server: the back/forward cache
 * keeps whole documents, and Next's router keeps the screens visited within
 * one document and replays them on Back. These two components make sure that
 * what the browser shows after a sign-out is decided by the server again.
 */

/**
 * Where an open admin screen asks whether it is still signed in, and gets the
 * session's current CSRF token (`src/app/api/auth/session`). 401 the moment the
 * session has ended.
 */
export const SESSION_ENDPOINT = '/api/auth/session';

/**
 * On every admin document. A document restored from the back/forward cache is
 * hidden until the server confirms the session is still alive: if it is, the
 * page comes back exactly as it was left — unsaved edits included — and if it
 * is not, or the server cannot be asked, the page reloads and the server
 * decides what to show. Chrome already drops a `no-store` page from that cache
 * when a cookie changes; this covers the other browsers, and a session that
 * expired or was revoked on the server while the cookie stayed the same.
 */
export function AdminDocumentGuard() {
  useEffect(() => {
    const onPageShow = async (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      // CSSOM, not markup: the CSP that refuses style attributes allows this.
      const root = document.documentElement;
      root.style.visibility = 'hidden';
      try {
        const response = await fetch(SESSION_ENDPOINT, { cache: 'no-store', credentials: 'same-origin' });
        if (response.ok) {
          root.style.visibility = '';
          return;
        }
      } catch {
        /* the server decides, below */
      }
      window.location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);
  return null;
}

/**
 * On the login screen. When it was reached by a client-side navigation — an
 * admin screen whose session had ended redirected here — the document it is in
 * still holds the admin screens visited before, and Back would replay them
 * from memory. Loading the login screen afresh discards that document: Back
 * then asks the server, which answers with this screen again.
 */
export function FreshDocument() {
  useEffect(() => {
    const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (!entry) return;
    let loadedAt: string;
    try {
      loadedAt = new URL(entry.name).pathname;
    } catch {
      return;
    }
    if (loadedAt !== window.location.pathname) window.location.replace(window.location.href);
  }, []);
  return null;
}
