'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export interface AttentionItem {
  key: string;
  title: string;
  detail: string;
  href: string;
  action: string;
  urgent?: boolean;
}

/** The same action queue appears at the start of each admin screen. */
export function AttentionPanel({ items }: { items: AttentionItem[] }) {
  const pathname = usePathname();
  if (pathname === '/admin/setup' || items.length === 0) return null;
  return (
    <section aria-labelledby="attention-title" className="mb-6 rounded-xl border-2 border-warning/60 bg-warning/10 p-4 sm:p-5">
      <h2 id="attention-title" className="text-lg font-bold text-ink">
        דורש טיפול <span className="num text-sm font-semibold">({items.length})</span>
      </h2>
      <ul className="mt-3 grid gap-3 xl:grid-cols-2">
        {items.map((item) => (
          <li key={item.key} className="rounded-lg border border-line bg-surface p-3">
            <p className="font-semibold text-ink">{item.urgent ? 'תקלה: ' : ''}{item.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">{item.detail}</p>
            <Link href={item.href} className="mt-2 inline-block rounded text-sm font-bold text-brand-800 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600">
              {item.action}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
