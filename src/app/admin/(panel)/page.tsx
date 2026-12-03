import Link from 'next/link';
import { allContentTypes } from '@core/content/registry';
import { listEntries } from '@core/content/entries';
import { listSubmissions } from '@core/forms/service';
import { PageHeader, Card, CardHeader, StatTile, Badge, EmptyState } from '@core/admin/ui';
import { Icon } from '@core/admin/icons';
import { launchReadiness } from '@core/content/readiness';
import { LaunchPanel } from '@core/admin/LaunchPanel';
import { BuildPathPanel } from '@core/admin/BuildPathPanel';
import { docsLink } from '@core/util/docs';
import { requireAdmin } from '@core/auth/require-admin';

/**
 * DASHBOARD.
 *
 * Answers, in order: is the site ready to launch, is anyone waiting for me,
 * and what should I work on next. Nothing technical unless it needs a
 * decision from the owner. The setup wizard is offered (in the attention
 * list), never forced: the owner can start editing content at once.
 */
export const dynamic = 'force-dynamic';

export default async function Dashboard() {
  await requireAdmin();
  const [submissions, readiness] = await Promise.all([
    listSubmissions({ limit: 5 }).catch(() => ({ submissions: [], total: 0, counts: {} as Record<string, number> })),
    launchReadiness().catch(() => null),
  ]);

  const typeCounts = await Promise.all(
    allContentTypes()
      .filter((type) => !type.admin?.hidden)
      .map(async (type) => {
        const [all, drafts] = await Promise.all([
          listEntries(type.name, { status: 'all', limit: 1 }).catch(() => ({ total: 0, entries: [] })),
          listEntries(type.name, { status: 'draft', limit: 1 }).catch(() => ({ total: 0, entries: [] })),
        ]);
        return { type, total: all.total, drafts: drafts.total };
      }),
  );

  const newSubmissions = submissions.counts.new ?? 0;

  return (
    <>
      <PageHeader
        title="לוח בקרה"
        description="מבט מהיר על מה שקורה באתר ומה מחכה לטיפול."
        actions={
          <a href="/" target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded border border-line-strong px-3.5 py-2 text-sm font-medium hover:border-brand-400">
            <Icon name="external" size={15} />
            צפייה באתר
          </a>
        }
      />

      {readiness ? <LaunchPanel readiness={readiness} /> : null}

      {/* Until launch: how the site gets built, and what is managed here. */}
      {readiness && !readiness.launched ? (
        <BuildPathPanel
          guides={{ build: docsLink('docs/guides/2-build.md'), agent: docsLink('docs/guides/ai-agent.md') }}
          firstContent={typeCounts[0] ? { href: `/admin/content/${typeCounts[0].type.name}`, label: typeCounts[0].type.label.plural } : null}
        />
      ) : null}

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <StatTile
          label="פניות חדשות"
          value={newSubmissions}
          hint={newSubmissions > 0 ? 'ממתינות לטיפול' : 'הכול טופל'}
          tone={newSubmissions > 0 ? 'warning' : 'neutral'}
        />
        <StatTile label="פניות בתיבה" value={submissions.total} hint="לא כולל פניות שנמחקו" />
      </div>

      {/* `minmax(0, …)` columns: a long e-mail address in an enquiry is cut
          short in its row instead of widening the page past a phone's screen. */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <Card>
          <CardHeader
            title="פניות אחרונות"
            description="כל מי שהשאיר פרטים באתר, לפי סדר הגעה."
            action={<Link href="/admin/inbox" className="text-sm font-semibold text-brand-700 hover:text-brand-800">לכל הפניות</Link>}
          />
          {submissions.submissions.length === 0 ? (
            <EmptyState
              title="עדיין לא התקבלו פניות"
              body="כשמישהו ימלא טופס באתר, הפנייה תופיע כאן ותישלח גם למייל אם הוגדרה התראה."
            />
          ) : (
            <ul className="divide-y divide-line">
              {submissions.submissions.map((item) => (
                <li key={item.id}>
                  <Link href={`/admin/inbox/${item.id}`} className="flex items-center gap-3 py-3 hover:bg-surface-alt">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink">{item.displayName || 'ללא שם'}</p>
                      <p className="truncate text-sm text-ink-muted" dir="auto">{item.contact}</p>
                    </div>
                    {item.status === 'new' ? <Badge tone="warning">חדשה</Badge> : null}
                    <time className="num shrink-0 text-xs text-ink-muted">
                      {new Date(item.createdAt).toLocaleDateString('he-IL')}
                    </time>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="התוכן שלך" description="כמה פריטים יש מכל סוג, וכמה עדיין לא פורסמו." />
            <ul className="divide-y divide-line">
              {typeCounts.map(({ type, total, drafts }) => (
                <li key={type.name}>
                  <Link href={`/admin/content/${type.name}`} className="flex items-center gap-3 py-2.5 hover:bg-surface-alt">
                    <Icon name={type.icon ?? 'document'} size={17} className="text-ink-muted" />
                    <span className="flex-1 text-sm font-medium text-ink">{type.label.plural}</span>
                    {drafts > 0 ? <Badge tone="neutral">{drafts} טיוטות</Badge> : null}
                    <span className="num text-sm text-ink-muted">{total}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>


        </div>
      </div>
    </>
  );
}
