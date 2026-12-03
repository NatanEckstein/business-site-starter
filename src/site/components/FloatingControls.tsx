import type { ReactNode } from 'react';

/**
 * EVERY FLOATING CONTROL, IN ONE LAYER.
 *
 * Floating buttons used to position themselves, each with its own `fixed`
 * corner, and each new one had to know about the others to stay clear of them.
 * Here the layout does that: one fixed layer along the bottom edge, a column
 * of controls in each bottom corner, and the cookie notice under them. Two
 * buttons in the same corner stack instead of overlapping, and while the
 * cookie notice is open the buttons sit above it rather than behind it — the
 * accessibility button stays reachable for the visitor who needs it to read
 * the notice.
 *
 * The layer itself lets clicks through (`pointer-events-none`); only the
 * controls in it take them. It sits under the header and the dialogs
 * (z-30), and is left out of print.
 *
 * Pass each corner its controls top to bottom: the last one sits in the corner.
 * The accessibility button goes last, wherever it is: its panel opens just
 * above it.
 */
export function FloatingControls({ start, end, bottom }: {
  /** The inline-start corner: right in a Hebrew site. */
  start?: ReactNode;
  /** The inline-end corner: left in a Hebrew site. */
  end?: ReactNode;
  /** A full-width bar under the controls, such as the cookie notice. */
  bottom?: ReactNode;
}) {
  return (
    <div data-floating-controls="" className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col print:hidden">
      <div className="flex items-end justify-between gap-3 p-3 sm:p-4">
        <div className="flex flex-col items-start gap-3 [&>*]:pointer-events-auto">{start}</div>
        <div className="flex flex-col items-end gap-3 [&>*]:pointer-events-auto">{end}</div>
      </div>
      {bottom}
    </div>
  );
}

/**
 * The corner the accessibility button goes in. "Automatic" is the corner the
 * WhatsApp button is not in (it sits at the inline start); "right" and "left"
 * are the screen's, whatever the site's direction.
 */
export function accessibilitySide(position: string | undefined, direction: 'rtl' | 'ltr'): 'start' | 'end' {
  if (position === 'right') return direction === 'rtl' ? 'start' : 'end';
  if (position === 'left') return direction === 'rtl' ? 'end' : 'start';
  return 'end';
}
