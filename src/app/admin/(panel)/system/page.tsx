import { runSystemReport } from '@core/util/health';
import { MAINTENANCE_STEP_LABELS, maintenanceStatus } from '@core/jobs/maintenance';
import { MaintenancePanel } from '@core/admin/MaintenancePanel';
import { DatabasePanel } from '@core/admin/DatabasePanel';
import { databaseReadiness, environmentLabel } from '@core/db/prepare';
import { listAuditPage } from '@core/util/audit';
import { securitySummary } from '@core/security/events';
import Link from 'next/link';
import { env } from '@core/env';
import { PageHeader, Card, CardHeader, StatusDot, Badge, Callout } from '@core/admin/ui';
import { requireAdmin } from '@core/auth/require-admin';

/**
 * System status.
 *
 * Answers the question a hosting panel cannot: does the *running server* see
 * the settings that were configured? Presence and length, and a short
 * fingerprint for what is not a secret — never a value. Also what has been
 * tried against the site in the last day, from the security event counters.
 */
export const dynamic = 'force-dynamic';
export const metadata = { title: 'מצב המערכת · ניהול' };

const GROUP_LABELS: Record<string, string> = {
  core: 'בסיס', database: 'מסדי נתונים', auth: 'התחברות',
  storage: 'אחסון קבצים', email: 'מייל', jobs: 'משימות מתוזמנות',
};

export default async function SystemPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const params = await searchParams;
  const auditSearch = params.audit?.trim() ?? '';
  const auditPage = Math.max(0, Number.parseInt(params.page ?? '0', 10) || 0);
  const pageSize = 50;
  const [report, auditResult, security, maintenance, databases] = await Promise.all([
    runSystemReport(),
    listAuditPage({ limit: pageSize, offset: auditPage * pageSize, search: auditSearch }).catch(() => ({ rows: [], total: 0 })),
    securitySummary(24).catch(() => []),
    maintenanceStatus(10).catch(() => null),
    databaseReadiness(),
  ]);
  const audit = auditResult.rows;
  const auditPageCount = Math.max(1, Math.ceil(auditResult.total / pageSize));
  const grouped = Object.entries(GROUP_LABELS).map(([key, label]) => ({
    key, label, vars: report.env.filter((item) => item.group === key),
  }));

  return (
    <>
      <PageHeader
        title="מצב המערכת"
        description={`סביבה: ${env.APP_ENV}. הדף מיועד למי שמתחזק את האתר.`}
      />

      {report.overall !== 'ok' ? (
        <div className="mb-5">
          <Callout tone={report.overall === 'down' ? 'danger' : 'warning'}
            title={report.overall === 'down' ? 'יש תקלה פעילה' : 'יש דברים שדורשים תשומת לב'}>
            הפרטים ברשימה למטה. כל שורה מסבירה מה לעשות.
          </Callout>
        </div>
      ) : null}

      <div className="mb-5 scroll-mt-6" id="databases">
        <Card>
          <CardHeader
            title="מסדי הנתונים"
            description="האתר שומר את התוכן והפניות בשני מסדי נתונים. באתר חדש מכינים אותם פעם אחת, ואחרי עדכון קוד שמשנה את המבנה – שוב, באותו כפתור."
          />
          <DatabasePanel view={{
            ...databases,
            environmentLabel: databases.environment ? environmentLabel(databases.environment) : 'לא ידועה',
          }} />
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="בדיקות" description="נבדק בזמן טעינת הדף." />
          <ul className="divide-y divide-line">
            {report.checks.map((check) => (
              <li key={check.key} className="flex items-start gap-3 py-3">
                <span className="mt-1.5"><StatusDot status={check.status} /></span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink">{check.label}</p>
                  <p className="break-words text-sm text-ink-muted">{check.detail}</p>
                  {check.action ? <p className="mt-1 text-sm text-ink-soft">{check.action}</p> : null}
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader
            title="משתני סביבה"
            description="הערכים עצמם לעולם אינם מוצגים. ליד ערך שאינו סוד מופיעה ״טביעה״ קצרה להשוואה בין סביבות; סוד מדווח רק כמוגדר או חסר."
          />
          <div className="space-y-5">
            {grouped.map((group) => (
              <section key={group.key}>
                <h3 className="mb-2 text-sm font-semibold text-ink">{group.label}</h3>
                <ul className="space-y-1.5">
                  {group.vars.map((item) => (
                    <li key={item.name} className="flex items-start gap-2 py-1 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-ink">{item.label}</span>
                        <span className="num block truncate text-xs text-ink-muted" dir="ltr">{item.name}</span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted">{item.help}</span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        {item.status === 'ok' ? <Badge tone="success">מוגדר</Badge>
                          : item.status === 'missing' ? <Badge tone={item.importance === 'optional' ? 'neutral' : 'danger'}>חסר</Badge>
                            : <Badge tone="danger">לא תקין</Badge>}
                        {item.fingerprint ? <span className="num text-xs text-ink-muted" dir="ltr">{item.fingerprint}</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Card>
      </div>

      <div className="mt-5 scroll-mt-6" id="maintenance">
        <Card>
          <CardHeader
            title="תחזוקה מתוזמנת"
            description="משימה שחוזרת על עצמה: שולחת שוב התראות מייל שנכשלו, ומוחקת מידע ישן לפי מדיניות השמירה – פניות שנמחקו, ספאם ויומנים. בלעדיה האתר לא עומד במה שמדיניות הפרטיות שלו מבטיחה."
          />
          {maintenance ? (
            <MaintenancePanel view={maintenance} siteUrl={env.SITE_URL} stepLabels={MAINTENANCE_STEP_LABELS} />
          ) : (
            <Callout tone="warning" title="לא ניתן לקרוא את תיעוד הריצות">
              מבנה מסד הניהול אינו מעודכן או שהמסד אינו זמין. השלימו אותו בכרטיס &quot;מסדי הנתונים&quot; בראש הדף, ובדקו את בדיקת &quot;מסד ניהול&quot;.
            </Callout>
          )}
        </Card>
      </div>

      <div className="mt-5">
        <Card>
          <CardHeader
            title="ניסיונות חשודים ב-24 השעות האחרונות"
            description="בקשות שנדחו: טוקנים שגויים, כניסות שנכשלו, פניות מאתרים אחרים. כל ניסיון נספר; רק דוגמאות בודדות נשמרות במלואן, כדי שהצפה לא תמלא את המסד."
          />
          {security.length === 0 ? (
            <p className="text-sm text-ink-muted">לא נרשמו ניסיונות כאלה.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {security.map((row) => (
                <li key={row.type} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">{row.label}</span>
                    <span className="num block text-xs text-ink-muted" dir="ltr">{row.type}</span>
                  </span>
                  <Badge tone={row.count >= 100 ? 'danger' : 'neutral'}>{row.count.toLocaleString('he-IL')} פעמים</Badge>
                  {row.sources > 0 ? <span className="text-xs text-ink-muted">{row.sources} רשתות</span> : null}
                  <span className="num text-xs text-ink-muted">אחרון: {new Date(row.lastSeenAt).toLocaleString('he-IL')}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-5">
        <Card>
          <CardHeader title="יומן פעולות" description="כל פעולה בניהול נרשמת. החיפוש והעמודים כוללים את כל היומן." />
          <form action="/admin/system" className="mb-3 flex gap-2">
            <input name="audit" defaultValue={auditSearch} placeholder="חיפוש בפעולה, בפריט או במבצע"
              className="min-w-0 flex-1 rounded border border-line-strong px-3 py-2 text-sm" />
            <button type="submit" className="rounded bg-ink px-3 py-2 text-sm font-semibold text-white">חיפוש</button>
            {auditSearch ? <Link href="/admin/system" className="rounded border border-line-strong px-3 py-2 text-sm">ניקוי</Link> : null}
          </form>
          <p className="mb-2 text-xs text-ink-muted">{auditResult.total} פעולות נמצאו</p>
          {audit.length === 0 ? (
            <p className="text-sm text-ink-muted">אין עדיין רשומות.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {audit.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="num shrink-0 text-xs text-ink-muted">
                    {new Date(row.createdAt).toLocaleString('he-IL')}
                  </span>
                  <span className="num font-medium" dir="ltr">{row.action}</span>
                  {row.entityType ? <span className="text-ink-muted">{row.entityType}</span> : null}
                  <span className="ms-auto truncate text-xs text-ink-muted" dir="ltr">{row.actorId}</span>
                  {!row.success ? <Badge tone="danger">נכשל</Badge> : null}
                </li>
              ))}
            </ul>
          )}
          {auditPageCount > 1 ? (
            <nav className="mt-4 flex items-center justify-center gap-3" aria-label="עמודי יומן פעולות">
              <Link href={auditPage === 0 ? '#' : auditHref(auditSearch, auditPage - 1)}
                aria-disabled={auditPage === 0}
                className={`rounded border border-line-strong px-3 py-2 text-sm ${auditPage === 0 ? 'pointer-events-none opacity-40' : ''}`}>הקודם</Link>
              <span className="num text-sm text-ink-muted">עמוד {auditPage + 1} מתוך {auditPageCount}</span>
              <Link href={auditPage + 1 >= auditPageCount ? '#' : auditHref(auditSearch, auditPage + 1)}
                aria-disabled={auditPage + 1 >= auditPageCount}
                className={`rounded border border-line-strong px-3 py-2 text-sm ${auditPage + 1 >= auditPageCount ? 'pointer-events-none opacity-40' : ''}`}>הבא</Link>
            </nav>
          ) : null}
        </Card>
      </div>
    </>
  );
}


function auditHref(search: string, page: number): string {
  const params = new URLSearchParams();
  if (search) params.set('audit', search);
  if (page > 0) params.set('page', String(page));
  const query = params.toString();
  return query ? `/admin/system?${query}` : '/admin/system';
}
