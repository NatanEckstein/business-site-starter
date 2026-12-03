'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ContentTypeDefinition, Entry } from '@core/content/types';
import { useAdmin } from './AdminProvider';
import { Badge, EmptyState } from './ui';
import { Icon } from './icons';

const PAGE_SIZE = 50;

interface Impact {
  linkedEntries: Array<{ id: string; type: string; title: string }>;
  settingsGroups: string[];
  redirects: Array<{ fromPath: string; toPath: string }>;
}

export function EntryList({ definition, entries, total: initialTotal }: {
  definition: ContentTypeDefinition;
  entries: Entry[];
  total: number;
}) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [items, setItems] = useState(entries);
  const [total, setTotal] = useState(initialTotal);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'draft' | 'published'>('all');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const params = new URLSearchParams({
        status: filter,
        search: search.trim(),
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      });
      const result = await request<{ entries: Entry[]; total: number }>(
        `/api/admin/v1/content/${definition.name}?${params}`,
      );
      if (result.ok && result.data) {
        setItems(result.data.entries);
        setTotal(result.data.total);
      } else {
        toast(result.error?.message ?? 'טעינת הרשימה נכשלה.', 'error');
      }
      setLoading(false);
    }, search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [definition.name, filter, page, request, search, toast]);

  function changeSearch(value: string) {
    setSearch(value);
    setPage(0);
  }

  function changeFilter(value: 'all' | 'draft' | 'published') {
    setFilter(value);
    setPage(0);
  }

  async function publish(entry: Entry, action: 'publish' | 'unpublish') {
    setBusy(entry.id);
    const result = await request<{ entry: Entry }>(`/api/admin/v1/content/${definition.name}/${entry.id}/${action}`, {
      method: 'POST', body: '{}',
    });
    setBusy(null);
    if (!result.ok || !result.data) {
      toast(result.error?.message ?? 'הפעולה נכשלה.', 'error');
      return;
    }
    setItems((current) => current.map((item) => (item.id === entry.id ? result.data!.entry : item)));
    toast(action === 'publish' ? 'פורסם באתר.' : 'הוסר מהאתר ונשמר כטיוטה.', 'success');
    router.refresh();
  }

  async function remove(entry: Entry) {
    setBusy(entry.id);
    const impactResult = await request<{ impact: Impact }>(`/api/admin/v1/content/${definition.name}/${entry.id}/impact`);
    setBusy(null);
    const impact = impactResult.ok ? impactResult.data?.impact : undefined;
    const details: string[] = [];
    if (impact?.linkedEntries.length) {
      const names = impact.linkedEntries.slice(0, 3).map((item) => item.title || 'ללא כותרת').join(', ');
      details.push(`• פריטי תוכן שמקשרים אליו: ${names}${impact.linkedEntries.length > 3 ? ` ועוד ${impact.linkedEntries.length - 3}` : ''}`);
    }
    if (impact?.settingsGroups.length) details.push(`• מקומות בהגדרות שמפנים אליו: ${impact.settingsGroups.join(', ')}`);
    if (impact?.redirects.length) details.push(`• הפניות כתובת שקשורות אליו: ${impact.redirects.length}`);
    const message = details.length
      ? `למחוק את "${entry.title}"?\n\nהמחיקה תשפיע גם על:\n${details.join('\n')}\n\nהקישורים עצמם לא יתוקנו אוטומטית ועלולים להוביל לדף שאינו קיים.`
      : `למחוק את "${entry.title}"? הוא יוסר מהאתר ויישמר בארכיון הפנימי.`;
    if (!window.confirm(message)) return;

    setBusy(entry.id);
    const result = await request(`/api/admin/v1/content/${definition.name}/${entry.id}`, { method: 'DELETE' });
    setBusy(null);
    if (!result.ok) {
      toast(result.error?.message ?? 'המחיקה נכשלה.', 'error');
      return;
    }
    setItems((current) => current.filter((item) => item.id !== entry.id));
    setTotal((current) => Math.max(0, current - 1));
    toast('הפריט הוסר מהאתר ונשלח לארכיון.', 'success');
    router.refresh();
  }

  const canReorder = Boolean(definition.admin?.sortable)
    && filter === 'all' && search.trim() === '' && page === 0 && total <= PAGE_SIZE;

  async function move(index: number, delta: number) {
    if (!canReorder) return;
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const reordered = [...items];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved!);
    setItems(reordered);
    const result = await request(`/api/admin/v1/content/${definition.name}/reorder`, {
      method: 'POST',
      body: JSON.stringify({ ids: reordered.map((item) => item.id) }),
    });
    if (!result.ok) toast('שינוי הסדר לא נשמר.', 'error');
    else toast('הסדר נשמר ומעודכן באתר.', 'success');
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="relative">
          <span className="sr-only">חיפוש בכל הפריטים</span>
          <span className="absolute start-[0.7rem] top-2.5 text-ink-muted"><Icon name="search" size={16} /></span>
          <input
            value={search}
            onChange={(event) => changeSearch(event.target.value)}
            placeholder="חיפוש בכל הפריטים"
            className="w-64 rounded border border-line-strong bg-surface py-2 pe-3 ps-9 text-sm"
          />
        </label>
        <div className="flex rounded border border-line-strong">
          {([['all', 'הכול'], ['published', 'מפורסם'], ['draft', 'טיוטה']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => changeFilter(value)}
              className={`px-3 py-2 text-sm ${filter === value ? 'bg-brand-50 font-semibold text-brand-800' : 'text-ink-soft'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="num ms-auto text-sm text-ink-muted">
          {loading ? 'טוען…' : `${total} פריטים`}
        </span>
      </div>

      {definition.admin?.sortable && !canReorder ? (
        <p className="mb-3 rounded border border-line bg-surface-alt px-3 py-2 text-xs text-ink-muted">
          שינוי סדר זמין כשהרשימה המלאה מוצגת ללא חיפוש או סינון. כך פריטים שאינם בעמוד הנוכחי אינם נפגעים.
        </p>
      ) : null}

      {items.length === 0 && !loading ? (
        <EmptyState
          title={search || filter !== 'all' ? 'לא נמצאו פריטים מתאימים' : (definition.admin?.emptyState?.title ?? `אין עדיין ${definition.label.plural}`)}
          body={search || filter !== 'all' ? 'נסה לשנות את החיפוש או הסינון.' : (definition.admin?.emptyState?.body ?? definition.description ?? '')}
          icon={<Icon name={definition.icon ?? 'document'} size={28} />}
          action={!search && filter === 'all' ? (
            <Link href={`/admin/content/${definition.name}/new`}
              className="rounded bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700">
              {definition.admin?.createLabel ?? `יצירת ${definition.label.singular}`}
            </Link>
          ) : undefined}
        />
      ) : (
        <ul className={`divide-y divide-line rounded-lg border border-line bg-surface transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {items.map((entry, index) => (
            <li key={entry.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              {definition.admin?.sortable ? (
                <span className="flex shrink-0 flex-col">
                  <button type="button" onClick={() => move(index, -1)} disabled={!canReorder || index === 0 || busy !== null}
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-muted hover:text-ink disabled:opacity-25" aria-label={`הזזה למעלה: ${entry.title || 'ללא כותרת'}`}>
                    <Icon name="chevron" size={14} className="rotate-90" />
                  </button>
                  <button type="button" onClick={() => move(index, 1)} disabled={!canReorder || index === items.length - 1 || busy !== null}
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-muted hover:text-ink disabled:opacity-25" aria-label={`הזזה למטה: ${entry.title || 'ללא כותרת'}`}>
                    <Icon name="chevron" size={14} className="-rotate-90" />
                  </button>
                </span>
              ) : null}

              <div className="min-w-0 flex-1">
                <Link href={`/admin/content/${definition.name}/${entry.id}`} className="font-medium text-ink hover:text-brand-700">
                  {entry.title || 'ללא כותרת'}
                </Link>
                <p className="num truncate text-xs text-ink-muted" dir="ltr">
                  {definition.route ? definition.route.pattern.replace('[slug]', entry.slug) : 'פריט פנימי ללא דף עצמאי'}
                </p>
              </div>

              {entry.featured ? <Badge tone="info">מודגש</Badge> : null}
              {entry.status === 'published' ? (
                entry.hasUnpublishedChanges
                  ? <Badge tone="warning">שינויים שמורים שטרם פורסמו</Badge>
                  : <Badge tone="success">מפורסם באתר</Badge>
              ) : <Badge tone="neutral">טיוטה – לא באתר</Badge>}

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={busy === entry.id}
                  onClick={() => publish(entry, entry.status === 'published' && !entry.hasUnpublishedChanges ? 'unpublish' : 'publish')}
                  className="rounded px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
                >
                  {busy === entry.id ? 'מבצע…' : entry.status === 'published' && !entry.hasUnpublishedChanges ? 'ביטול פרסום' : entry.status === 'published' ? 'פרסום השינויים' : 'פרסום באתר'}
                </button>
                {definition.kind === 'collection' ? (
                  <button
                    type="button"
                    disabled={busy === entry.id}
                    onClick={() => remove(entry)}
                    className="rounded p-1.5 text-ink-muted hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                    aria-label={`מחיקת ${entry.title}`}
                  >
                    <Icon name="close" size={15} />
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {pageCount > 1 ? (
        <nav aria-label="עמודי תוצאות" className="mt-4 flex items-center justify-center gap-3">
          <button type="button" disabled={page === 0 || loading} onClick={() => setPage((current) => Math.max(0, current - 1))}
            className="rounded border border-line-strong px-3 py-2 text-sm disabled:opacity-40">העמוד הקודם</button>
          <span className="num text-sm text-ink-muted">עמוד {page + 1} מתוך {pageCount}</span>
          <button type="button" disabled={page + 1 >= pageCount || loading} onClick={() => setPage((current) => current + 1)}
            className="rounded border border-line-strong px-3 py-2 text-sm disabled:opacity-40">העמוד הבא</button>
        </nav>
      ) : null}
    </>
  );
}
