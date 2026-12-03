import Link from 'next/link';
import { listSubmissions } from '@core/forms/service';
import { allForms, getForm } from '@core/forms/registry';
import { PageHeader, Badge, EmptyState, Card } from '@core/admin/ui';
import { Icon } from '@core/admin/icons';
import { requireAdmin } from '@core/auth/require-admin';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'פניות · ניהול' };

const PAGE_SIZE = 50;
const STATUS_LABELS: Record<string, string> = {
  new: 'חדשות', in_progress: 'בטיפול', done: 'טופלו', irrelevant: 'לא רלוונטי', spam: 'ספאם',
};

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const params = await searchParams;
  const status = params.status ?? 'all';
  const search = params.search?.trim() ?? '';
  const page = Math.max(0, Number.parseInt(params.page ?? '0', 10) || 0);
  const { submissions, counts, total } = await listSubmissions({
    status, search, limit: PAGE_SIZE, offset: page * PAGE_SIZE,
  });
  const severalForms = allForms().length > 1;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <PageHeader
        title="פניות"
        description="כל מי שהשאיר פרטים באתר. אפשר ליצור קשר, לעדכן סטטוס ולהוסיף הערות פנימיות."
        actions={
          // eslint-disable-next-line @next/next/no-html-link-for-pages -- authenticated file download
          <a href="/api/admin/v1/export/submissions"
            className="inline-flex items-center gap-1.5 rounded border border-line-strong px-3.5 py-2 text-sm font-medium hover:border-brand-400">
            <Icon name="download" size={15} />
            ייצוא ל-CSV
          </a>
        }
      />

      <form action="/admin/inbox" method="get" className="mb-4 flex flex-wrap gap-2">
        {status !== 'all' ? <input type="hidden" name="status" value={status} /> : null}
        <label className="min-w-64 flex-1">
          <span className="sr-only">חיפוש בכל הפניות</span>
          <input name="search" defaultValue={search} placeholder="חיפוש בשם, בטלפון, במייל או בתוכן הפנייה"
            className="w-full rounded border border-line-strong bg-surface px-3 py-2 text-sm" />
        </label>
        <button type="submit" className="rounded bg-ink px-4 py-2 text-sm font-semibold text-white">חיפוש</button>
        {search ? <Link href={inboxHref(status, '', 0)}
          className="rounded border border-line-strong px-4 py-2 text-sm">ניקוי</Link> : null}
      </form>

      <nav aria-label="סינון לפי סטטוס" className="mb-4 flex flex-wrap gap-2">
        <FilterLink status="all" current={status} label="הכול" count={status === 'all' ? total : Object.values(counts).reduce((sum, count) => sum + count, 0)} search={search} />
        {Object.entries(STATUS_LABELS).map(([key, label]) => (
          <FilterLink key={key} status={key} current={status} label={label} count={counts[key] ?? 0} search={search} />
        ))}
      </nav>

      <p className="mb-3 text-sm text-ink-muted">{total} פניות מתאימות</p>

      {submissions.length === 0 ? (
        <EmptyState
          title={search || status !== 'all' ? 'לא נמצאו פניות מתאימות' : 'אין פניות להצגה'}
          body={search || status !== 'all'
            ? 'נסה לשנות את החיפוש או הסינון.'
            : allForms().length === 0
              ? 'לא הוגדר אף טופס באתר.'
              : 'כשמישהו ימלא טופס באתר, הפנייה תופיע כאן – גם אם שליחת המייל נכשלה.'}
          icon={<Icon name="inbox" size={28} />}
        />
      ) : (
        <Card className="!p-0">
          <ul className="divide-y divide-line">
            {submissions.map((item) => (
              <li key={item.id}>
                <Link href={`/admin/inbox/${item.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-alt">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink">{item.displayName || 'ללא שם'}</p>
                    <p className="truncate text-sm text-ink-muted" dir="auto">{item.contact || '–'}</p>
                  </div>
                  {severalForms ? <Badge tone="info">{getForm(item.formKey)?.label ?? item.formKey}</Badge> : null}
                  <Badge tone={item.status === 'new' ? 'warning' : item.status === 'done' ? 'success' : 'neutral'}>
                    {STATUS_LABELS[item.status] ?? item.status}
                  </Badge>
                  <time className="num shrink-0 text-xs text-ink-muted">
                    {new Date(item.createdAt).toLocaleDateString('he-IL')}
                  </time>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {pageCount > 1 ? (
        <nav aria-label="עמודי פניות" className="mt-4 flex items-center justify-center gap-3">
          <Link aria-disabled={page === 0} href={page === 0 ? '#' : inboxHref(status, search, page - 1)}
            className={`rounded border border-line-strong px-3 py-2 text-sm ${page === 0 ? 'pointer-events-none opacity-40' : ''}`}>העמוד הקודם</Link>
          <span className="num text-sm text-ink-muted">עמוד {page + 1} מתוך {pageCount}</span>
          <Link aria-disabled={page + 1 >= pageCount} href={page + 1 >= pageCount ? '#' : inboxHref(status, search, page + 1)}
            className={`rounded border border-line-strong px-3 py-2 text-sm ${page + 1 >= pageCount ? 'pointer-events-none opacity-40' : ''}`}>העמוד הבא</Link>
        </nav>
      ) : null}
    </>
  );
}

function inboxHref(status: string, search: string, page = 0): string {
  const params = new URLSearchParams();
  if (status !== 'all') params.set('status', status);
  if (search) params.set('search', search);
  if (page > 0) params.set('page', String(page));
  const query = params.toString();
  return query ? `/admin/inbox?${query}` : '/admin/inbox';
}

function FilterLink({ status, current, label, count, search }: {
  status: string; current: string; label: string; count: number; search: string;
}) {
  const active = current === status;
  return (
    <Link href={inboxHref(status, search, 0)} aria-current={active ? 'page' : undefined}
      className={`rounded-pill border px-3.5 py-1.5 text-sm transition-colors ${
        active ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line-strong text-ink-soft hover:border-brand-400'
      }`}>
      {label} <span className="num text-xs">{count}</span>
    </Link>
  );
}
