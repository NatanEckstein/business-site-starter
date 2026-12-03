'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAdmin } from './AdminProvider';
import { Icon } from './icons';
import { DestinationPicker } from './DestinationPicker';

export interface RedirectRow {
  id: string; fromPath: string; toPath: string; statusCode: number; enabled: boolean; note: string;
}
interface DestinationName { value: string; label: string }

export function RedirectsManager({ rows, destinations = [] }: {
  rows: RedirectRow[];
  destinations?: DestinationName[];
}) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const labels = new Map(destinations.map((item) => [item.value, item.label]));

  async function add() {
    setBusy(true);
    const result = await request('/api/admin/v1/redirects', {
      method: 'POST',
      body: JSON.stringify({ fromPath: from.trim(), toPath: to.trim(), note: 'נוצר ידנית' }),
    });
    setBusy(false);
    if (result.ok) {
      setFrom(''); setTo('');
      toast('ההפניה הקבועה נוספה ותיכנס לתוקף תוך שניות ספורות.', 'success');
      router.refresh();
    } else toast(result.error?.message ?? 'ההוספה נכשלה.', 'error');
  }

  async function remove(id: string) {
    if (!window.confirm('למחוק את ההפניה? קישורים ישנים לכתובת המקור יפסיקו להגיע ליעד.')) return;
    const result = await request(`/api/admin/v1/redirects/${id}`, { method: 'DELETE' });
    if (result.ok) { toast('ההפניה נמחקה.', 'success'); router.refresh(); }
    else toast(result.error?.message ?? 'המחיקה נכשלה.', 'error');
  }

  return (
    <div>
      <p className="mb-3 text-xs leading-relaxed text-ink-muted">
        הפניה קבועה (301/308 Redirect) מעבירה מבקר ו-Google מכתובת ישנה לכתובת חדשה ושומרת על ערך הקישור
        שנצבר לכתובת הישנה. שני המספרים מציינים אותו דבר: ״הדף עבר לצמיתות״.
      </p>
      <div className="mb-4 space-y-3 rounded border border-line bg-surface-alt p-3">
        <div>
          <p className="mb-1 text-sm font-medium text-ink">מאיזו כתובת להעביר</p>
          <DestinationPicker value={from} onChange={setFrom} label="מאיזו כתובת להעביר" />
          <p className="mt-1 text-xs text-ink-muted">זו כתובת המקור. בדרך כלל בוחרים כתובת ישנה או מזינים אותה באפשרות המותאמת.</p>
        </div>
        <div>
          <p className="mb-1 text-sm font-medium text-ink">לאן להעביר</p>
          <DestinationPicker value={to} onChange={setTo} label="לאן להעביר" />
        </div>
        <button type="button" onClick={add} disabled={busy || !from.trim() || !to.trim()}
          title={!from.trim() || !to.trim() ? 'יש לבחור כתובת מקור וכתובת יעד.' : undefined}
          className="rounded bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? 'מוסיף…' : 'הוספת הפניה'}
        </button>
        {!busy && (!from.trim() || !to.trim()) ? (
          <p className="text-xs text-ink-muted">הכפתור יופעל לאחר בחירת כתובת המקור וכתובת היעד.</p>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted">אין הפניות. הן נוצרות אוטומטית גם כשכתובת של דף שפורסם משתנה.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{labels.get(row.fromPath) ?? 'כתובת קודמת'} → {labels.get(row.toPath) ?? 'כתובת מותאמת'}</span>
                <span className="num block truncate text-xs text-ink-muted" dir="ltr">{row.fromPath} → {row.toPath}</span>
              </span>
              <span className="shrink-0 text-xs text-ink-muted" title={`קוד HTTP ${row.statusCode}`}>
                {row.statusCode === 302 ? 'הפניה זמנית' : 'הפניה קבועה'}
              </span>
              <button type="button" onClick={() => remove(row.id)}
                className="shrink-0 rounded p-1.5 text-ink-muted hover:bg-danger/10 hover:text-danger" aria-label="מחיקת הפניה">
                <Icon name="close" size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
