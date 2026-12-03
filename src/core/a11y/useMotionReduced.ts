'use client';

import { useSyncExternalStore } from 'react';
import { motionReduced, subscribePreferences } from './store';

/**
 * Should script-driven motion stop now? For a site component that moves with
 * script — a rotating gallery, a counter, a scroll effect — which CSS cannot
 * stop.
 *
 * Follows every way the visitor can ask: the toolbar in this tab, the toolbar
 * in another tab of the site (a `storage` event), and the system's reduced
 * motion setting changing while the page is open. The `site:a11y` event alone
 * hears only the first, so a component that listens for it keeps moving after
 * the visitor stopped motion anywhere else. False on the server, which never
 * knows the visitor's preferences; the first render in the browser corrects it.
 *
 * Outside React, the same answer is `motionReduced()` read inside a
 * `subscribePreferences()` listener (`./store`).
 */
export function useMotionReduced(): boolean {
  return useSyncExternalStore(subscribePreferences, motionReduced, serverSnapshot);
}

const serverSnapshot = () => false;
