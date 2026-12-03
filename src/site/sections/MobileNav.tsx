'use client';

import { telHref } from '@core/util/phone';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@site/components/Icon';

/**
 * Mobile navigation.
 *
 * The panel opens from the inline start edge, traps focus, closes on Escape and
 * on route change, and restores focus to the trigger — the behaviours people
 * with a keyboard or a screen reader depend on and that a div-with-a-click
 * quietly omits.
 */
export function MobileNav({ items, ctaLabel, ctaHref, phone, phoneDisplay }: {
  items: Array<{ label: string; href: string }>;
  ctaLabel?: string;
  ctaHref: string;
  phone?: string;
  phoneDisplay?: string;
}) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
      if (event.key === 'Tab' && panelRef.current) {
        const focusable = panelRef.current.querySelectorAll<HTMLElement>('a, button');
        if (focusable.length === 0) return;
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    panelRef.current?.querySelector<HTMLElement>('a')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <div className="ms-auto shrink-0 md:hidden">
      {/*
        Rendered in full on the server and shown or hidden with `hidden`.
      */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="mobile-nav"
        aria-label={open ? 'סגירת התפריט' : 'פתיחת התפריט'}
        data-dialog-open="mobile-nav-root"
        data-label-open="סגירת התפריט"
        data-label-closed="פתיחת התפריט"
        className="group inline-flex h-10 w-10 items-center justify-center rounded border border-line text-ink"
      >
        <Icon name="menu" size={22} className="group-aria-expanded:hidden" />
        <Icon name="close" size={22} className="hidden group-aria-expanded:block" />
      </button>

      <div id="mobile-nav-root" hidden={!open}>
        <div className="fixed inset-0 z-40 bg-ink/30" onClick={() => setOpen(false)} data-dialog-close aria-hidden />
        <div
          id="mobile-nav"
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label="תפריט"
          className="fixed inset-y-0 start-0 z-50 flex w-[min(20rem,85vw)] flex-col gap-1 overflow-y-auto border-e border-line bg-surface p-5 shadow-lg"
        >
          <div className="mb-4 flex items-center justify-between">
            <span className="font-display text-base font-bold">תפריט</span>
            <button
              type="button"
              onClick={() => { setOpen(false); triggerRef.current?.focus(); }}
              data-dialog-close
              className="inline-flex h-9 w-9 items-center justify-center rounded border border-line"
            >
              <Icon name="close" size={20} title="סגירה" />
            </button>
          </div>

          {items.map((item) => (
            <Link
              key={`${item.href}-${item.label}`}
              href={item.href}
              onClick={() => setOpen(false)}
              data-dialog-close
              className="rounded px-3 py-3 text-lg font-medium text-ink transition-colors hover:bg-surface-alt"
            >
              {item.label}
            </Link>
          ))}

          <div className="mt-auto space-y-3 border-t border-line pt-4">
            {telHref(phone) ? (
              <a href={telHref(phone)!} dir="ltr" className="block text-start text-lg font-semibold text-brand-700">
                {phoneDisplay || phone}
              </a>
            ) : null}
            {ctaLabel ? (
              <Link href={ctaHref} onClick={() => setOpen(false)} data-dialog-close className="block rounded bg-brand-600 px-5 py-3 text-center text-base font-semibold text-white">
                {ctaLabel}
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
