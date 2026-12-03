'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useMotionReduced } from '@core/a11y/useMotionReduced';

/**
 * CONTENT THAT ROTATES BY ITSELF, BUILT AS THE GUIDANCE SAYS.
 *
 * The browser suite's probe for script-driven motion
 * (`tests/e2e/motion.spec.ts`), and the smallest example of the rules in
 * `.claude/skills/build-site/references/accessibility.md` ("Content that
 * changes by itself"):
 *
 * - it stops while motion is stopped — by the toolbar in this tab or another
 *   tab of the site, or by the system setting, also when that changes while
 *   the page is open (`useMotionReduced`);
 * - while it rotates, a visible control in the component stops it;
 * - it waits while the pointer or the focus is inside it, and while the tab
 *   is in the background;
 * - moving by hand always works, and is never undone by the timer.
 */

const ROTATE_EVERY_MS = 5000;

const ITEMS = ['הפריט הראשון', 'הפריט השני', 'הפריט השלישי'];

export function RotatingFixture() {
  const motionReduced = useMotionReduced();
  const [index, setIndex] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  // Hydrated: the suite waits for this before it moves the clock.
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);

  const rotating = !motionReduced && !stopped;
  const advancing = rotating && !hovered && !focused;

  useEffect(() => {
    if (!advancing) return;
    const timer = window.setInterval(() => {
      // A tab in the background does not move on behind the visitor's back.
      if (!document.hidden) setIndex((current) => (current + 1) % ITEMS.length);
    }, ROTATE_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [advancing]);

  const move = (step: number) => setIndex((current) => (current + step + ITEMS.length) % ITEMS.length);

  return (
    <section
      aria-roledescription="רצועה מתחלפת"
      aria-label="פריטים מתחלפים לבדיקה"
      data-qa-rotating={ready ? 'ready' : undefined}
      className="rounded-lg border border-line p-5"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}
    >
      {/* Announced when it changes only while it is not changing by itself. */}
      <div aria-live={rotating ? 'off' : 'polite'}>
        <p className="text-2xl">{ITEMS[index]}</p>
        <p className="num text-sm text-ink-muted" data-qa-position="">פריט {index + 1} מתוך {ITEMS.length}</p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => move(-1)} className="rounded border border-line-strong px-3 py-2">הקודם</button>
        <button type="button" onClick={() => move(1)} className="rounded border border-line-strong px-3 py-2">הבא</button>
        {motionReduced ? null : (
          <button type="button" onClick={() => setStopped((current) => !current)} className="rounded border border-line-strong px-3 py-2">
            {stopped ? 'המשך ההחלפה' : 'עצירת ההחלפה'}
          </button>
        )}
      </div>
    </section>
  );
}

const subscribeNothing = () => () => undefined;
