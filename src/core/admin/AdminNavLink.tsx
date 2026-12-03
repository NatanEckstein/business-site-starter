'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Icon } from './icons';

export function AdminNavLink({ href, icon, children, exact = false }: {
  href: string; icon?: string; children: ReactNode; exact?: boolean;
}) {
  const pathname = usePathname();
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <li>
      <Link
        href={href}
        aria-current={active ? 'page' : undefined}
        className={`flex items-center gap-2.5 rounded px-3 py-2 text-sm transition-colors ${
          active ? 'bg-brand-50 font-semibold text-brand-800' : 'text-ink-soft hover:bg-surface-alt hover:text-ink'
        }`}
      >
        {icon ? <Icon name={icon} size={17} className="shrink-0 text-ink-muted" /> : null}
        {children}
      </Link>
    </li>
  );
}
