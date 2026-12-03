'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  A11Y_FEATURES, DEFAULT_PREFERENCES, TEXT_LEVEL_MAX, TEXT_LEVEL_MIN, isDefaultPreferences, stepText, textPercent,
  type A11yPreferences, type A11yToggle,
} from './preferences';
import {
  SERVER_PREFERENCES, SERVER_SYSTEM_PREFERENCES, applyPreferences, clearAppliedPreferences, loadPreferences,
  savePreferences, subscribePreferences, systemPreferences,
} from './store';

/**
 * THE ACCESSIBILITY TOOLBAR.
 *
 * Three pieces, placed by the site layout where each belongs:
 *
 *   <AccessibilityShortcut/>  right after the skip link: a keyboard user
 *                             reaches the adjustments with a second Tab, not
 *                             after the whole page
 *   <AccessibilityButton/>    the small round button, in the floating dock
 *   <AccessibilityPanel/>     the panel itself, a dialog
 *
 * They share one open/closed state, so either trigger opens the same panel
 * and focus goes back to whichever one opened it.
 *
 * The markup is complete on the server (`data-dialog-open`, `data-a11y-*`
 * mark its parts), so the page is right before the script runs.
 *
 * Nothing here is styled with a colour of its own: the panel takes the site's
 * surface, ink, line, radius and fonts from the design tokens, and its accent
 * is the brand colour, darkened only where contrast needs it
 * (`--a11y-accent`, `@core/a11y/theme`). A switch that the visitor's system
 * already forces on — reduced motion, more contrast — is shown on, says so,
 * and cannot be switched off from here.
 */

export const A11Y_ROOT_ID = 'a11y-root';
export const A11Y_PANEL_ID = 'a11y-panel';
const TITLE_ID = 'a11y-panel-title';
const TEXT_LABEL_ID = 'a11y-text-label';
const TOGGLES_LABEL_ID = 'a11y-toggles-label';

const ACCENT_BG = 'bg-[rgb(var(--a11y-accent))] text-[rgb(var(--a11y-on-accent))]';

// ── Shared open state ───────────────────────────────────────────────────────

type PanelState = { open: boolean };
let panelState: PanelState = { open: false };
let opener: HTMLElement | null = null;
const panelListeners = new Set<() => void>();

function setPanel(open: boolean, from?: HTMLElement | null) {
  if (open && from) opener = from;
  if (panelState.open === open) return;
  panelState = { open };
  for (const listener of panelListeners) listener();
}

function subscribePanel(listener: () => void) {
  panelListeners.add(listener);
  return () => panelListeners.delete(listener);
}

const getPanel = () => panelState;
const SERVER_PANEL: PanelState = { open: false };

function usePanel(): PanelState {
  return useSyncExternalStore(subscribePanel, getPanel, () => SERVER_PANEL);
}

function usePreferences(): A11yPreferences {
  return useSyncExternalStore(subscribePreferences, loadPreferences, () => SERVER_PREFERENCES);
}

function useSystem() {
  return useSyncExternalStore(subscribePreferences, systemPreferences, () => SERVER_SYSTEM_PREFERENCES);
}

/** Props both triggers share: what a screen reader needs to know. */
function triggerProps(open: boolean) {
  return {
    type: 'button' as const,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': open,
    'aria-controls': A11Y_PANEL_ID,
    'data-dialog-open': A11Y_ROOT_ID,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => setPanel(!panelState.open, event.currentTarget),
  };
}

// ── Triggers ────────────────────────────────────────────────────────────────

/**
 * A skip-link twin: invisible until focused, then shown where the skip link
 * shows. Render it directly after the skip link.
 */
export function AccessibilityShortcut() {
  const { open } = usePanel();
  return (
    <button
      {...triggerProps(open)}
      className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-3 focus:rounded focus:bg-brand-600 focus:px-4 focus:py-2 focus:text-white"
    >
      התאמות נגישות
    </button>
  );
}

/** The round floating button. Shows a dot while any adjustment is on. */
export function AccessibilityButton({ className = '' }: { className?: string }) {
  const { open } = usePanel();
  const preferences = usePreferences();
  const active = !isDefaultPreferences(preferences);
  return (
    <button
      {...triggerProps(open)}
      title="התאמות נגישות"
      data-a11y-trigger=""
      className={`relative inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full shadow-lg ring-2 ring-surface transition-[filter,box-shadow] duration-fast hover:shadow-xl hover:brightness-110 ${ACCENT_BG} ${className}`}
    >
      <AccessibilityIcon className="h-7 w-7" />
      <span className="sr-only">התאמות נגישות</span>
      <span data-a11y-indicator="" hidden={!active}>
        <span aria-hidden className="absolute -end-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-surface bg-success" />
        <span className="sr-only"> (יש התאמות פעילות)</span>
      </span>
    </button>
  );
}

// ── The panel ───────────────────────────────────────────────────────────────

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export interface AccessibilityPanelProps {
  /**
   * Which bottom corner the panel opens from on a wide screen, just above the
   * floating button — which is therefore the bottom-most control in its
   * corner. On a phone the panel is a bottom sheet.
   */
  side?: 'start' | 'end';
  /** The accessibility statement. Omit to leave the link out. */
  statementHref?: string;
}

export function AccessibilityPanel({ side = 'end', statementHref }: AccessibilityPanelProps) {
  const { open } = usePanel();
  const preferences = usePreferences();
  const system = useSystem();
  const panelRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('');

  // The pre-paint script has already applied what was stored; this covers a
  // visit that reached the site shell by client-side navigation, where that
  // script never ran, and pauses autoplaying video. Leaving the site shell
  // (into the admin) takes the attributes away with it.
  useEffect(() => {
    applyPreferences(loadPreferences());
    return () => clearAppliedPreferences();
  }, []);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const inside = panel.contains(document.activeElement);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [open]);

  function close(restoreFocus: boolean) {
    setPanel(false);
    if (restoreFocus && opener && opener.isConnected) opener.focus();
  }

  function announce(message: string) {
    // Cleared first, so the same message twice is announced twice.
    setStatus('');
    window.setTimeout(() => setStatus(message), 60);
  }

  const update = (next: A11yPreferences) => savePreferences(next);
  const toggle = (key: A11yToggle, locked: boolean) => {
    if (locked) return;
    update({ ...preferences, [key]: !preferences[key] });
  };
  const changeText = (delta: number) => {
    const next = stepText(preferences, delta);
    if (next.text !== preferences.text) update(next);
  };
  const reset = () => {
    if (isDefaultPreferences(preferences)) return;
    update({ ...DEFAULT_PREFERENCES });
    announce('כל ההתאמות אופסו. האתר מוצג כפי שעוצב.');
  };

  const active = !isDefaultPreferences(preferences);
  const percent = textPercent(preferences.text);
  const corner = side === 'start' ? 'sm:start-4' : 'sm:end-4';

  return (
    <div id={A11Y_ROOT_ID} hidden={!open}>
      {/* Transparent on purpose: the page stays visible, so each change can be judged as it is made. */}
      <div className="fixed inset-0 z-50" data-dialog-close="" aria-hidden onClick={() => close(true)} />
      <div
        id={A11Y_PANEL_ID}
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        tabIndex={-1}
        data-dialog-initial=""
        className={`fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col overflow-y-auto overscroll-contain rounded-t-2xl border border-line bg-surface text-ink shadow-lg focus-visible:!shadow-lg focus-visible:!outline-none sm:inset-x-auto sm:bottom-[4.75rem] ${corner} sm:max-h-[calc(100dvh-5.75rem)] sm:w-[23.5rem] sm:max-w-[calc(100vw-2rem)] sm:rounded-card`}
      >
        {/* The title shares its row with the icon and the close button; the
            description gets the full width, so it stays readable at 200%. The
            icon is decoration and keeps a fixed size. */}
        <div className="border-b border-line px-5 pb-4 pt-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span aria-hidden className={`inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full ${ACCENT_BG}`}>
                <AccessibilityIcon className="h-[20px] w-[20px]" />
              </span>
              <h2 id={TITLE_ID} className="min-w-0 font-display text-lg font-bold leading-tight">התאמות נגישות</h2>
            </div>
            <button
              type="button"
              data-dialog-close=""
              onClick={() => close(true)}
              aria-label="סגירת התאמות הנגישות"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line text-ink transition-colors hover:bg-surface-alt"
            >
              <Glyph d="M6 6l12 12M18 6 6 18" className="h-5 w-5" />
            </button>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">ההתאמות נשמרות בדפדפן הזה וחלות בכל עמודי האתר.</p>
        </div>

        <div className="flex flex-col gap-5 px-5 py-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p id={TEXT_LABEL_ID} className="font-semibold">גודל טקסט</p>
            <div role="group" aria-labelledby={TEXT_LABEL_ID} className="flex items-center gap-1 rounded-pill border border-line bg-surface-alt p-1">
              <StepButton
                label="הקטנת הטקסט"
                step={-1}
                disabled={preferences.text <= TEXT_LEVEL_MIN}
                onStep={changeText}
                d="M5 12h14"
              />
              <output data-a11y-text-value="" aria-live="polite" className="num min-w-[4.5ch] text-center font-semibold">
                {percent}%
              </output>
              <StepButton
                label="הגדלת הטקסט"
                step={1}
                disabled={preferences.text >= TEXT_LEVEL_MAX}
                onStep={changeText}
                d="M12 5v14M5 12h14"
              />
            </div>
          </div>

          <div>
            <p id={TOGGLES_LABEL_ID} className="sr-only">התאמות תצוגה</p>
            <div role="group" aria-labelledby={TOGGLES_LABEL_ID} className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-2.5 [&>*:last-child:nth-child(odd)]:col-[1/-1]">
              {A11Y_FEATURES.map((feature) => {
                const locked = (feature.key === 'motion' && system.motion) || (feature.key === 'contrast' && system.contrast);
                const on = locked || preferences[feature.key];
                return (
                  <div key={feature.key} className="flex">
                    <button
                      type="button"
                      data-a11y-toggle={feature.key}
                      aria-pressed={on}
                      aria-disabled={locked || undefined}
                      aria-describedby={`a11y-desc-${feature.key}`}
                      onClick={() => toggle(feature.key, locked)}
                      className="group relative flex w-full flex-col items-start gap-2 rounded-card border-2 border-line bg-surface p-3 text-start text-sm font-semibold transition-colors hover:border-line-strong aria-pressed:border-[rgb(var(--a11y-accent))] aria-pressed:bg-[rgb(var(--a11y-accent)/0.07)] aria-disabled:cursor-default"
                    >
                      <FeatureIcon name={feature.key} className="h-6 w-6 text-[rgb(var(--a11y-accent))] group-aria-pressed:text-ink" />
                      <span className="pe-6">{feature.label}</span>
                      <span data-a11y-system="" hidden={!locked} className="text-xs font-normal text-ink-soft">
                        פעיל לפי הגדרות המכשיר
                      </span>
                      <span aria-hidden className={`absolute end-2 top-2 hidden h-5 w-5 items-center justify-center rounded-full group-aria-pressed:flex ${ACCENT_BG}`}>
                        <Glyph d="m5 13 4 4L19 7" className="h-3.5 w-3.5" strokeWidth={2.5} />
                      </span>
                    </button>
                    <span id={`a11y-desc-${feature.key}`} className="sr-only">{feature.description}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4">
          <button
            type="button"
            data-a11y-reset=""
            aria-disabled={!active || undefined}
            onClick={reset}
            className="inline-flex items-center gap-2 rounded-pill border border-line-strong px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt aria-disabled:cursor-default aria-disabled:text-ink-muted aria-disabled:hover:bg-transparent"
          >
            <Glyph d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4.5h4.5" className="h-4 w-4 rtl:-scale-x-100" />
            איפוס כל ההתאמות
          </button>
          {statementHref ? (
            <Link
              href={statementHref}
              data-dialog-close=""
              onClick={() => close(false)}
              className="text-sm font-semibold text-ink underline underline-offset-4 hover:text-brand-700"
            >
              הצהרת הנגישות
            </Link>
          ) : null}
        </div>
        <p data-a11y-status="" role="status" className="sr-only">{status}</p>
      </div>
    </div>
  );
}

function StepButton({ label, step, disabled, onStep, d }: {
  label: string;
  step: number;
  disabled: boolean;
  onStep: (delta: number) => void;
  d: string;
}) {
  // `aria-disabled`, not `disabled`: a disabled button drops keyboard focus,
  // and a visitor pressing "larger" until the limit would lose their place.
  return (
    <button
      type="button"
      data-a11y-step={String(step)}
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onStep(step)}
      className="inline-flex h-10 w-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-surface aria-disabled:cursor-default aria-disabled:text-ink-muted aria-disabled:hover:bg-transparent"
    >
      <Glyph d={d} className="h-5 w-5" strokeWidth={2} />
    </button>
  );
}

// ── Icons ───────────────────────────────────────────────────────────────────
// Drawn here rather than taken from the site's icon set: the site's icons are
// a design decision a client build may redraw or remove; these are part of the
// engine.

function Glyph({ d, className, strokeWidth = 1.75, children }: { d?: string; className?: string; strokeWidth?: number; children?: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false" className={className}>
      {d ? <path d={d} /> : null}
      {children}
    </svg>
  );
}

/** The figure with open arms: the widely recognised symbol for accessibility. */
export function AccessibilityIcon({ className }: { className?: string }) {
  return (
    <Glyph className={className} strokeWidth={1.9}>
      <circle cx="12" cy="4.6" r="1.9" fill="currentColor" stroke="none" />
      <path d="M4.5 8.4c2.5.8 5 1.2 7.5 1.2s5-.4 7.5-1.2M12 9.6v4.6m0 0-3.2 6.6M12 14.2l3.2 6.6" />
    </Glyph>
  );
}

const FEATURE_PATHS: Record<A11yToggle, ReactNode> = {
  contrast: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none" />
    </>
  ),
  links: <path d="M10 14a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 1 0-5.7-5.7L11.5 6.9M14 10a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 1 0 5.7 5.7l1.3-1.3" />,
  motion: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M10 9v6M14 9v6" />
    </>
  ),
  spacing: <path d="M10 6h10M10 12h10M10 18h10M5 4v16M3 6.5 5 4l2 2.5M3 17.5 5 20l2-2.5" />,
  font: <path d="M3.5 19 8.5 5l5 14M5.4 14h6.2M16 10.5a3 3 0 0 1 4.5 2.4V19m0-3.3c-.6-.9-1.6-1.4-2.8-1.4-1.6 0-2.7.9-2.7 2.2s1 2.1 2.5 2.1c1.4 0 2.5-.8 3-2" />,
};

function FeatureIcon({ name, className }: { name: A11yToggle; className?: string }) {
  return <Glyph className={className}>{FEATURE_PATHS[name]}</Glyph>;
}
