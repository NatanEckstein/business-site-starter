import { getAdminSettings, settingsGroups, findSettingsGaps } from '@core/content/settings';
import { PageHeader, Callout } from '@core/admin/ui';
import { SettingsForm } from '@core/admin/SettingsForm';
import { requireAdmin } from '@core/auth/require-admin';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'הגדרות האתר · ניהול' };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ group?: string; field?: string }> }) {
  await requireAdmin();
  const params = await searchParams;
  const [settings, gaps] = await Promise.all([getAdminSettings(), findSettingsGaps()]);

  return (
    <>
      <PageHeader
        title="הגדרות האתר"
        description="פרטי העסק, יצירת קשר, תפריטים והופעה בגוגל. כל שינוי כאן מתעדכן בכל מקום באתר שבו הפרט מופיע."
      />

      {gaps.length > 0 ? (
        <div className="mb-5">
          <Callout tone="warning" title="שדות חובה שעדיין ריקים">
            <ul className="mt-1.5 list-disc space-y-1 ps-5">
              {gaps.map((gap) => (
                <li key={`${gap.group}.${gap.field}`}>
                  <a href={gap.href} className="font-semibold underline">{gap.groupLabel} › {gap.label}</a> – {gap.why}
                </li>
              ))}
            </ul>
          </Callout>
        </div>
      ) : null}

      <SettingsForm
        key={params.group ?? 'business'}
        groups={settingsGroups}
        values={settings as unknown as Record<string, Record<string, unknown>>}
        initialGroup={params.group}
        focusField={params.field}
      />
    </>
  );
}
