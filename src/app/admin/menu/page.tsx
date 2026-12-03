import Link from 'next/link';
import { requireAdmin } from '@core/auth/require-admin';
import { allContentTypes } from '@core/content/registry';
import { Icon } from '@core/admin/icons';
import { AdminNavGroup } from '@core/admin/AdminNavGroup';
import { adminNavigation } from '@core/admin/navigation';
import { AdminDocumentGuard } from '@core/admin/SessionGuards';
import { SubmitButton } from '@core/admin/SubmitButton';

/** Mobile navigation for the admin — a full page rather than a cramped drawer. */
export const dynamic = 'force-dynamic';
export const metadata = { title: 'תפריט ניהול', robots: { index: false, follow: false } };

export default async function AdminMenu() {
  await requireAdmin('/admin/menu');
  const groups = adminNavigation(allContentTypes());

  return (
    <main id="main" className="min-h-dvh bg-surface-alt px-4 py-6">
      <AdminDocumentGuard />
      <h1 className="mb-5 text-xl font-bold">תפריט ניהול</h1>
      <div className="space-y-6">
        {groups.map((group) => (
          <section key={group.label}>
            {group.fixed ? <h2 className="mb-2 text-sm font-semibold text-ink-muted">{group.label}</h2> : null}
            {!group.fixed ? (
              <AdminNavGroup label={group.label} paths={group.links.map((link) => link.href)}>
                {group.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="flex items-center gap-3 rounded px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600">
                      <Icon name={link.icon} size={18} className="text-ink-muted" />
                      <span className="flex-1 font-medium text-ink">{link.label}</span>
                    </Link>
                  </li>
                ))}
              </AdminNavGroup>
            ) : (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {group.links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className="flex items-center gap-3 px-4 py-3">
                    <Icon name={link.icon} size={18} className="text-ink-muted" />
                    <span className="flex-1 font-medium text-ink">{link.label}</span>
                    <Icon name="chevron" size={16} className="text-ink-muted" />
                  </Link>
                </li>
              ))}
            </ul>
            )}
          </section>
        ))}
      </div>

      <form action="/api/auth/logout" method="post" className="mt-6">
        <SubmitButton pendingLabel="יוצא…" className="w-full rounded border border-line-strong bg-surface px-4 py-3 font-semibold text-ink-soft">
          יציאה
        </SubmitButton>
      </form>
    </main>
  );
}
