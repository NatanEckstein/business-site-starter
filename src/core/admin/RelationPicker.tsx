'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAdmin } from './AdminProvider';
import { Icon } from './icons';

interface Option { id: string; title: string; status: string; slug?: string }
const PAGE_SIZE = 30;

export function RelationPicker({ type, value, many, maxItems, onChange }: {
  type: string;
  value: string | string[] | null;
  many: boolean;
  maxItems?: number;
  onChange: (value: string | string[] | null) => void;
}) {
  const { request, toast } = useAdmin();
  const selected = useMemo(() => (many ? (Array.isArray(value) ? value : []) : value ? [value as string] : []), [many, value]);
  const [known, setKnown] = useState<Option[]>([]);
  const [options, setOptions] = useState<Option[]>([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [typeLabel, setTypeLabel] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({
      status: 'all', search, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE),
    });
    const result = await request<{ entries: Option[]; total: number }>(`/api/admin/v1/content/${type}?${params}`);
    if (result.ok && result.data) {
      setOptions(result.data.entries);
      setKnown((current) => [...current, ...result.data!.entries.filter((item) => !current.some((old) => old.id === item.id))]);
      setTotal(result.data.total);
      // Nothing to link yet: name the type the person should go and create.
      if (result.data.total === 0) {
        const types = await request<{ options: Array<{ value: string; label: string }> }>(
          '/api/admin/v1/options?kind=content-types',
        );
        if (types.ok && types.data) {
          setTypeLabel(types.data.options.find((option) => option.value === type)?.label ?? '');
        }
      }
    }
    setLoading(false);
  }, [page, request, search, type]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  useEffect(() => {
    const missing = selected.filter((id) => !known.some((item) => item.id === id));
    if (!missing.length) return;
    void Promise.all(missing.map((id) => request<{ entry: Option }>(`/api/admin/v1/content/${type}/${id}`)))
      .then((results) => {
        const found = results.flatMap((result) => result.ok && result.data ? [result.data.entry] : []);
        if (found.length) setKnown((current) => [...current, ...found.filter((item) => !current.some((old) => old.id === item.id))]);
      });
  }, [known, request, selected, type]);

  function toggle(option: Option) {
    const active = selected.includes(option.id);
    if (!many) {
      onChange(active ? null : option.id);
      return;
    }
    if (active) onChange(selected.filter((id) => id !== option.id));
    else if (maxItems && selected.length >= maxItems) toast(`אפשר לבחור עד ${maxItems} פריטים.`, 'error');
    else onChange([...selected, option.id]);
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="mt-1.5 rounded border border-line bg-surface-alt p-3">
      {selected.length > 0 ? (
        <div className="mb-3 flex flex-wrap gap-2">
          {selected.map((id) => {
            const option = known.find((item) => item.id === id);
            return (
              <span key={id} className="inline-flex items-center gap-1 rounded-pill border border-brand-300 bg-brand-50 px-2.5 py-1 text-sm text-brand-800">
                {option?.title ?? 'פריט מקושר שנטען…'}
                {option?.status && option.status !== 'published' ? <small>(טיוטה)</small> : null}
                <a href={`/admin/content/${type}/${id}`} target="_blank" rel="noopener noreferrer"
                  title="פתיחת הפריט המקושר בלשונית חדשה" aria-label={`פתיחת ${option?.title ?? 'הפריט המקושר'} בלשונית חדשה`}
                  className="rounded p-0.5 hover:bg-brand-100"><Icon name="external" size={12} /></a>
                <button type="button" onClick={() => many ? onChange(selected.filter((itemId) => itemId !== id)) : onChange(null)}
                  aria-label="הסרת הקישור" className="rounded p-0.5 hover:bg-brand-100"><Icon name="close" size={12} /></button>
              </span>
            );
          })}
        </div>
      ) : <p className="mb-2 text-xs text-ink-muted">לא נבחר פריט. השדה יישאר ללא קישור.</p>}

      <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }}
        placeholder="חיפוש בכל הפריטים לפי שם או כתובת"
        className="w-full rounded border border-line-strong bg-surface px-3 py-2 text-sm" />

      <div className="mt-2 max-h-64 divide-y divide-line overflow-y-auto rounded border border-line bg-surface" aria-busy={loading}>
        {options.map((option) => {
          const active = selected.includes(option.id);
          return (
            <button key={option.id} type="button" onClick={() => toggle(option)} aria-pressed={active}
              className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-surface-alt">
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{option.title || 'ללא כותרת'}</span><span className="num block truncate text-xs text-ink-muted" dir="ltr">{option.slug}</span></span>
              {option.status !== 'published' ? <span className="text-xs text-warning">טיוטה</span> : <span className="text-xs text-success">מפורסם</span>}
              {active ? <Icon name="check" size={16} className="text-brand-700" /> : null}
            </button>
          );
        })}
        {!loading && options.length === 0 ? (
          <div className="p-4 text-center text-sm text-ink-muted">
            {search.trim() ? (
              <p>לא נמצאו פריטים התואמים לחיפוש ״{search.trim()}״.</p>
            ) : (
              <>
                <p>עדיין אין {typeLabel || 'פריטים'} במערכת, ולכן אין מה לקשר.</p>
                <a href={`/admin/content/${type}`} target="_blank" rel="noopener noreferrer"
                  className="mt-1 inline-block font-medium text-brand-700 underline">
                  מעבר למסך {typeLabel || 'הפריטים'} בלשונית נפרדת ליצירת הפריט הראשון
                </a>
              </>
            )}
          </div>
        ) : null}
        {loading ? <p className="p-4 text-center text-sm text-ink-muted">טוען מכל המאגר…</p> : null}
      </div>

      {pageCount > 1 ? (
        <div className="mt-2 flex items-center justify-center gap-2">
          <button type="button" disabled={page === 0 || loading} onClick={() => setPage((current) => current - 1)} className="rounded border border-line px-2 py-1 text-xs disabled:opacity-40">הקודם</button>
          <span className="num text-xs text-ink-muted">{page + 1}/{pageCount}</span>
          <button type="button" disabled={page + 1 >= pageCount || loading} onClick={() => setPage((current) => current + 1)} className="rounded border border-line px-2 py-1 text-xs disabled:opacity-40">הבא</button>
        </div>
      ) : null}
    </div>
  );
}
