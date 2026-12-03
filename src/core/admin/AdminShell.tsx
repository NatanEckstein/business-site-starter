import Link from 'next/link';
import { env } from '@core/env';
import { allContentTypes } from '@core/content/registry';
import { adminNavigation } from './navigation';
import { Icon } from './icons';
import { AdminNavLink } from './AdminNavLink';
import { AdminNavGroup } from './AdminNavGroup';
import { AttentionPanel, type AttentionItem } from './AttentionPanel';
import { SubmitButton } from './SubmitButton';

/**
 * Admin shell.
 *
 * The sidebar is grouped by what the owner is trying to do — content, the
 * inbox, how the site performs, how it is configured — not by database table.
 * Content sections are generated from the registry, so a new content type
 * appears here by itself.
 */
export function AdminShell({ email, children, health, attention = [] }: {
  email: string;
  children: React.ReactNode;
  health?: { status: 'ok' | 'warn' | 'down'; issues: number };
  attention?: AttentionItem[];
}) {
  const sections = adminNavigation(allContentTypes());
  // APP_ENV, the one switch every security decision reads — not the host's
  // own variables. A self-hosted preview runs with NODE_ENV=production and no
  // VERCEL_ENV, and was shown no banner at all.
  const nonProduction = !env.isProd;
  const environmentLabel = env.isPreview ? 'סביבת תצוגה מקדימה' : 'סביבת פיתוח';

  return (
    <div className="flex min-h-dvh bg-surface-alt">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-e border-line bg-surface lg:flex">
        <div className="border-b border-line px-5 py-4">
          <Link href="/admin" className="font-display text-base font-bold text-ink">ניהול האתר</Link>
          <p className="mt-0.5 truncate text-xs text-ink-muted" dir="ltr">{email}</p>
          {nonProduction ? <p className="mt-2 rounded bg-warning/15 px-2 py-1 text-xs font-bold text-ink">{environmentLabel}</p> : null}
        </div>

        <nav aria-label="ניווט ניהול" className="flex-1 overflow-y-auto px-3 py-4">
          {sections.map((section) => {
            const links = section.links.map((link) => (
              <AdminNavLink key={link.href} href={link.href} icon={link.health ? (health?.status === 'ok' ? 'check' : 'shield') : link.icon} exact={link.exact}>
                {link.label}
                {link.health && health && health.issues > 0 ? (
                  <span className={`num ms-auto rounded-pill px-1.5 text-xs font-bold ${health.status === 'down' ? 'bg-danger text-white' : 'bg-warning text-white'}`}>
                    {health.issues}
                  </span>
                ) : null}
              </AdminNavLink>
            ));
            return section.fixed
              ? <NavGroup key={section.label} label={section.label}>{links}</NavGroup>
              : (
                <AdminNavGroup key={section.label} label={section.label} paths={[...section.links.map((link) => link.href), ...(section.label === 'הגדרות' ? ['/admin/setup'] : [])]}>
                  {links}
                </AdminNavGroup>
              );
          })}
        </nav>

        <div className="border-t border-line p-3">
          <a
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 rounded px-3 py-2 text-sm text-ink-soft hover:bg-surface-alt"
          >
            <Icon name="external" size={16} />
            צפייה באתר
          </a>
          <form action="/api/auth/logout" method="post">
            <SubmitButton pendingLabel="יוצא…" className="flex w-full items-center gap-2 rounded px-3 py-2 text-sm text-ink-soft hover:bg-surface-alt">
              <Icon name="close" size={16} />
              יציאה
            </SubmitButton>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <MobileBar email={email} environmentLabel={nonProduction ? environmentLabel : null} />
        {/* Ink on the warning tint: the warning colour itself reads at only about 4.2:1 on its own tint. */}
        {nonProduction ? (
          <div role="status" className="border-b border-warning/30 bg-warning/10 px-4 py-2 text-center text-sm font-semibold text-ink">
            אתה עובד ב{environmentLabel}. השינויים כאן אינם משפיעים בהכרח על האתר החי.
          </div>
        ) : null}
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <AttentionPanel items={attention} />
          {children}
        </main>
      </div>
    </div>
  );
}

function NavGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      <p className="mb-1.5 px-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</p>
      <ul className="space-y-0.5">{children}</ul>
    </div>
  );
}

function MobileBar({ email, environmentLabel }: { email: string; environmentLabel: string | null }) {
  return (
    <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface px-4 py-3 lg:hidden">
      <Link href="/admin" className="font-display font-bold text-ink">ניהול</Link>
      <span className="truncate text-xs text-ink-muted" dir="ltr">{email}</span>
      {environmentLabel ? <span className="rounded bg-warning/15 px-2 py-0.5 text-xs font-bold text-ink">{environmentLabel}</span> : null}
      <Link href="/admin/menu" className="ms-auto rounded border border-line px-3 py-1.5 text-sm">תפריט</Link>
    </div>
  );
}
