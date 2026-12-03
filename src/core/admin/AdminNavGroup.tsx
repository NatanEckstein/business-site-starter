'use client';

import { useId, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Icon } from './icons';

export function AdminNavGroup({ label, paths, children }: {
  label: string; paths: string[]; children: ReactNode;
}) {
  const pathname = usePathname();
  const id = useId();
  const active = paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  const [selection, setSelection] = useState({ pathname, open: active });
  const open = selection.pathname === pathname ? selection.open : active;
  return (
    <div className="mb-4">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setSelection({ pathname, open: !open })}
        className="flex w-full items-center gap-2 rounded px-3 py-2 text-start text-sm font-semibold text-ink hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600">
        {label}
        <Icon name="chevron" size={15} className={`ms-auto transition-transform duration-150 ${open ? '-rotate-90' : ''}`} />
      </button>
      <ul id={id} hidden={!open} className="mt-1 space-y-0.5">{children}</ul>
    </div>
  );
}
