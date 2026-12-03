import { getAdminSettings, isInitialSetupComplete, settingsGroups } from '@core/content/settings';
import { evaluateSetup } from '@core/content/setup';
import { siteSettingsDefaults } from '@site/settings';
import { SettingsForm } from '@core/admin/SettingsForm';
import { PageHeader } from '@core/admin/ui';
import Link from 'next/link';
import { requireAdmin } from '@core/auth/require-admin';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'הגדרת האתר · ניהול' };

export default async function SetupPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  await requireAdmin();
  const [values, complete, params] = await Promise.all([getAdminSettings(), isInitialSetupComplete(), searchParams]);
  const progress = evaluateSetup(values as unknown as Record<string, Record<string, unknown>>, settingsGroups, siteSettingsDefaults);
  const groups = settingsGroups.filter((group) => group.setupOrder != null);
  const selected = groups.some((group) => group.key === params.step)
    ? params.step
    : groups.find((group) => !progress.steps.find((step) => step.key === group.key)?.complete)?.key ?? groups[0]?.key;

  return (
    <>
      <PageHeader title={complete ? 'הגדרת האתר הושלמה' : 'בוא נגדיר את האתר שלך'}
        description="מתקדמים שלב אחר שלב. אפשר לחזור ולערוך כל פרט גם לאחר סיום ההגדרה." />
      {complete ? (
        <p className="mb-5 rounded-lg border border-success bg-success/10 p-4 text-sm text-ink">
          ההגדרה הראשונית הושלמה. <Link href="/admin" className="font-semibold underline">מעבר ללוח הבקרה</Link>
        </p>
      ) : (
        <p className="mb-5 rounded-lg border border-line bg-surface-alt p-4 text-sm text-ink-soft">
          <strong className="text-ink">בונים את האתר עם סוכן AI?</strong> אפשר לדלג: תנו לו את הפרטים, והוא יזין אותם מהקוד.
          מה שתשמרו כאן יישמר כעריכה שלכם, והתוכן מהקוד לא ידרוס אותו.
        </p>
      )}
      <SettingsForm mode="wizard" groups={groups} values={values as unknown as Record<string, Record<string, unknown>>}
        defaults={siteSettingsDefaults} initialGroup={selected} />
    </>
  );
}
