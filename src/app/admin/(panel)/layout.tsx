import { requireAdmin } from '@core/auth/require-admin';
import { issueCsrfToken } from '@core/security/csrf';
import { AdminShell } from '@core/admin/AdminShell';
import { AdminProvider } from '@core/admin/AdminProvider';
import { runSystemReport } from '@core/util/health';
import { env } from '@core/env';
import { findSettingsGaps, isInitialSetupComplete } from '@core/content/settings';
import { listSubmissions } from '@core/forms/service';
import type { AttentionItem } from '@core/admin/AttentionPanel';

/**
 * Admin shell layout. `requireAdmin` runs here, so every screen underneath is
 * gated — and the API enforces the same rules independently on each request.
 */
export const dynamic = 'force-dynamic';
export const metadata = { title: 'ניהול האתר', robots: { index: false, follow: false } };

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  const csrfToken = issueCsrfToken(admin.sessionId);

  let health: { status: 'ok' | 'warn' | 'down'; issues: number } | undefined;
  let attention: AttentionItem[] = [];
  try {
    const [report, gaps, setupComplete, submissions] = await Promise.all([
      runSystemReport(), findSettingsGaps(), isInitialSetupComplete(),
      listSubmissions({ limit: 1 }).catch(() => null),
    ]);
    health = {
      status: report.overall,
      issues: report.checks.filter((c) => c.status !== 'ok').length,
    };
    // One item while the setup wizard is unfinished; its gaps are the wizard's
    // steps. After it, a gap that reappears is named on its own.
    if (!setupComplete && gaps.length) attention.push({
      key: 'setup', title: 'הגדרת האתר עדיין לא הושלמה',
      detail: `חסרים ${gaps.length} פרטים: ${gaps.map((gap) => gap.label).join(', ')}. אפשר להמשיך לערוך תוכן בינתיים.`,
      href: '/admin/setup', action: 'להמשך ההגדרה',
    });
    else for (const gap of gaps) attention.push({
      key: `setting:${gap.group}.${gap.field}`, title: `${gap.groupLabel}: ${gap.label}`,
      detail: gap.why, href: gap.href, action: 'למילוי הפרט',
    });
    const newCount = submissions?.counts.new ?? 0;
    if (newCount > 0) attention.push({
      key: 'new-submissions', title: `${newCount} פניות חדשות`,
      detail: 'לקוחות שפנו דרך האתר ממתינים למענה.', href: '/admin/inbox', action: 'לפתיחת הפניות',
    });
    for (const check of report.checks.filter((item) => item.status !== 'ok' && item.key !== 'settings')) {
      const item: AttentionItem = {
        key: `system:${check.key}`, title: check.label,
        detail: check.attention ?? check.action ?? check.detail, href: check.href ?? '/admin/system',
        action: check.attentionAction ?? 'לבדיקת מצב המערכת', urgent: check.status === 'down',
      };
      // Preparing the databases comes before everything else on a new site.
      if (check.key === 'databases') attention.unshift(item);
      else attention.push(item);
    }
  } catch {
    health = { status: 'down', issues: 1 };
  }

  return (
    <AdminProvider csrfToken={csrfToken} email={admin.email} siteUrl={env.SITE_URL}>
      <AdminShell email={admin.email} health={health} attention={attention}>{children}</AdminShell>
    </AdminProvider>
  );
}
