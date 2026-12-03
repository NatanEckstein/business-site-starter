import {
  A11Y_CHANGE_EVENT, A11Y_STORAGE_KEY, DEFAULT_PREFERENCES, preferenceAttributes, readPreferences,
  serializePreferences, type A11yPreferences,
} from './preferences';

/**
 * The visitor's preferences as browser state, for the React toolbar and for
 * any site component that has to know (`motionReduced`).
 *
 * Storage can be blocked (private modes, strict settings); every access is
 * guarded, and a visitor whose browser refuses storage still gets every
 * adjustment — it just lasts for the page rather than the visit.
 */

/** The last value read from storage, so an unchanged value keeps its identity. */
let snapshot: { raw: string | null; preferences: A11yPreferences } | null = null;
/** Where the preferences live when the browser refuses storage: this page only. */
let memory: A11yPreferences = DEFAULT_PREFERENCES;

let storageChecked: boolean | null = null;
function storageWorks(): boolean {
  if (storageChecked !== null) return storageChecked;
  try {
    const probe = `${A11Y_STORAGE_KEY}.probe`;
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    storageChecked = true;
  } catch {
    storageChecked = false;
  }
  return storageChecked;
}

/**
 * The preferences in force. The same object is returned until they change, so
 * it can be a `useSyncExternalStore` snapshot.
 */
export function loadPreferences(): A11yPreferences {
  if (!storageWorks()) return memory;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(A11Y_STORAGE_KEY);
  } catch {
    return memory;
  }
  if (!snapshot || snapshot.raw !== raw) snapshot = { raw, preferences: readPreferences(raw) };
  return snapshot.preferences;
}

/** The server never knows the visitor's preferences: it renders the defaults. */
export const SERVER_PREFERENCES: A11yPreferences = DEFAULT_PREFERENCES;

const pausedVideos = new WeakSet<HTMLVideoElement>();

/**
 * Reflect preferences on `<html>`, where `a11y.css` and the high-contrast
 * tokens read them. With motion stopped — by the visitor here or by their
 * system — a video that started by itself is paused, and resumed when motion
 * is allowed again; CSS cannot stop a video.
 */
export function applyPreferences(preferences: A11yPreferences, root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(preferenceAttributes(preferences))) {
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }
  const still = preferences.motion || systemPreferences().motion;
  for (const video of Array.from(document.querySelectorAll<HTMLVideoElement>('video[autoplay]'))) {
    if (still && !video.paused) {
      video.pause();
      pausedVideos.add(video);
    } else if (!still && pausedVideos.has(video)) {
      pausedVideos.delete(video);
      video.play().catch(() => undefined);
    }
  }
}

/** Remove every attribute this layer sets, e.g. when the site shell unmounts. */
export function clearAppliedPreferences(root: HTMLElement = document.documentElement): void {
  for (const name of Object.keys(preferenceAttributes(DEFAULT_PREFERENCES))) root.removeAttribute(name);
}

export function savePreferences(preferences: A11yPreferences): void {
  const raw = serializePreferences(preferences);
  memory = readPreferences(raw);
  if (storageWorks()) {
    try {
      if (raw === null) window.localStorage.removeItem(A11Y_STORAGE_KEY);
      else window.localStorage.setItem(A11Y_STORAGE_KEY, raw);
    } catch {
      /* full or revoked mid-visit: the choice holds for this page only */
      storageChecked = false;
    }
  }
  applyPreferences(loadPreferences());
  window.dispatchEvent(new Event(A11Y_CHANGE_EVENT));
}

/**
 * Changes from this tab, from another tab of the same site (`storage`), and
 * from the system preferences the toolbar reflects. A change from another tab
 * is applied to this page before `onChange` runs, so `motionReduced()` read
 * inside it is already current.
 */
export function subscribePreferences(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== A11Y_STORAGE_KEY) return;
    applyPreferences(loadPreferences());
    onChange();
  };
  const queries = [REDUCED_MOTION, MORE_CONTRAST].map((query) => window.matchMedia(query));
  window.addEventListener(A11Y_CHANGE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  for (const query of queries) query.addEventListener('change', onChange);
  return () => {
    window.removeEventListener(A11Y_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
    for (const query of queries) query.removeEventListener('change', onChange);
  };
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const MORE_CONTRAST = '(prefers-contrast: more)';

export interface SystemPreferences {
  /** The system asks for reduced motion: animation is already stopped, whatever the toolbar says. */
  motion: boolean;
  /** The system asks for more contrast: the high-contrast palette already applies. */
  contrast: boolean;
}

let systemSnapshot: SystemPreferences = { motion: false, contrast: false };

/** The system preferences the toolbar shows as already in force. Stable between changes. */
export function systemPreferences(): SystemPreferences {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return systemSnapshot;
  const motion = window.matchMedia(REDUCED_MOTION).matches;
  const contrast = window.matchMedia(MORE_CONTRAST).matches;
  if (motion !== systemSnapshot.motion || contrast !== systemSnapshot.contrast) systemSnapshot = { motion, contrast };
  return systemSnapshot;
}

export const SERVER_SYSTEM_PREFERENCES: SystemPreferences = { motion: false, contrast: false };

/**
 * Should motion be avoided right now? For site components that animate with
 * script — a carousel, a counter, a scroll effect — which CSS cannot stop.
 * True when the visitor stopped animation in the toolbar or their system asks
 * for reduced motion.
 *
 * To follow it, a React component calls `useMotionReduced()`
 * (`./useMotionReduced`); other code reads this inside a
 * `subscribePreferences()` listener. Never `A11Y_CHANGE_EVENT` alone: it
 * fires only for the toolbar in this tab, not for a change made in another
 * tab of the site or in the system's settings while the page is open.
 */
export function motionReduced(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.hasAttribute('data-a11y-motion') || systemPreferences().motion;
}
