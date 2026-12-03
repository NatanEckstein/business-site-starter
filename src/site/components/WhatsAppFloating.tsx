'use client';

import { Icon } from './Icon';

/** Placed in a corner by `FloatingControls`, which keeps it clear of the other floating buttons. */
export function WhatsAppFloating({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      aria-label="פתיחת שיחת וואטסאפ"
      className="group inline-flex h-14 items-center justify-center gap-2 rounded-pill border border-white/30 bg-success px-4 text-white shadow-lg transition-transform motion-ok:hover:-translate-y-1">
      <Icon name="whatsapp" size={27} title="וואטסאפ" />
      <span className="hidden whitespace-nowrap text-sm font-bold sm:inline">פנייה בוואטסאפ</span>
    </a>
  );
}
