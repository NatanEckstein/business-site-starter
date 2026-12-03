'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAdmin } from './AdminProvider';
import { telHref, whatsappHref } from '@core/util/phone';

const STATUSES: Array<{ value: string; label: string }> = [
  { value: 'new', label: 'חדשה' },
  { value: 'in_progress', label: 'בטיפול' },
  { value: 'done', label: 'טופלה' },
  { value: 'irrelevant', label: 'לא רלוונטי' },
  { value: 'spam', label: 'ספאם' },
];

export function SubmissionActions({ id, status, phone, email }: {
  id: string;
  status: string;
  phone?: string;
  email?: string;
}) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [current, setCurrent] = useState(status);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const tel = telHref(phone);
  const whatsapp = whatsappHref(phone);

  async function setStatus(value: string) {
    setBusy(true);
    const result = await request(`/api/admin/v1/submissions/${id}`, {
      method: 'PATCH', body: JSON.stringify({ status: value }),
    });
    setBusy(false);
    if (result.ok) {
      setCurrent(value);
      toast('הסטטוס עודכן.', 'success');
      router.refresh();
    } else toast(result.error?.message ?? 'העדכון נכשל.', 'error');
  }

  async function addNote() {
    if (!note.trim()) return;
    setBusy(true);
    const result = await request(`/api/admin/v1/submissions/${id}/notes`, {
      method: 'POST', body: JSON.stringify({ note }),
    });
    setBusy(false);
    if (result.ok) {
      setNote('');
      toast('ההערה נוספה.', 'success');
      router.refresh();
    } else toast(result.error?.message ?? 'ההוספה נכשלה.', 'error');
  }

  async function anonymize() {
    if (!window.confirm('להסיר את כל הפרטים האישיים מהפנייה? הפעולה אינה ניתנת לביטול, אך הסטטוס והתאריך יישמרו לצורכי סטטיסטיקה.')) return;
    setBusy(true);
    const result = await request(`/api/admin/v1/submissions/${id}/anonymize`, { method: 'POST', body: '{}' });
    setBusy(false);
    if (result.ok) {
      toast('הפרטים האישיים הוסרו.', 'success');
      router.refresh();
    } else toast(result.error?.message ?? 'האנונימיזציה נכשלה.', 'error');
  }

  async function remove() {
    if (!window.confirm('למחוק את הפנייה? היא תוסתר ותימחק סופית בתום תקופת השמירה.')) return;
    setBusy(true);
    const result = await request(`/api/admin/v1/submissions/${id}`, { method: 'DELETE' });
    setBusy(false);
    if (result.ok) {
      toast('הפנייה נמחקה.', 'success');
      router.push('/admin/inbox');
    } else toast(result.error?.message ?? 'המחיקה נכשלה.', 'error');
  }

  return (
    <div className="space-y-5">
      {phone || email ? (
        <div>
          <p className="mb-2 text-sm font-medium text-ink">יצירת קשר מהירה</p>
          <div className="flex flex-wrap gap-2">
            {tel ? <a href={tel} className="rounded border border-line-strong px-3 py-2 text-sm font-semibold hover:border-brand-400">חיוג</a> : null}
            {email ? <a href={`mailto:${email}`} className="rounded border border-line-strong px-3 py-2 text-sm font-semibold hover:border-brand-400">שליחת מייל</a> : null}
            {whatsapp ? <a href={whatsapp} target="_blank" rel="noreferrer" className="rounded border border-line-strong px-3 py-2 text-sm font-semibold hover:border-brand-400">WhatsApp</a> : null}
          </div>
        </div>
      ) : <p className="text-sm text-ink-muted">לא נמצאו בפנייה טלפון או מייל תקינים ליצירת קשר מהירה.</p>}

      <div>
        <p className="mb-2 text-sm font-medium text-ink">סטטוס</p>
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((option) => (
            <button key={option.value} type="button" disabled={busy} onClick={() => setStatus(option.value)}
              aria-pressed={current === option.value}
              className={`rounded border px-3 py-1.5 text-sm transition-colors ${current === option.value
                ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800'
                : 'border-line-strong text-ink-soft hover:border-brand-400'}`}>
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="note" className="mb-1.5 block text-sm font-medium text-ink">הערה פנימית</label>
        <textarea id="note" rows={3} value={note} onChange={(event) => setNote(event.target.value)}
          placeholder="למשל: דיברתי בטלפון, שולח הצעה ביום ראשון"
          className="w-full rounded border border-line-strong px-3 py-2 text-sm" />
        <p className="mt-1 text-xs text-ink-muted">ההערות נראות רק לך, לעולם לא לשולח הפנייה.</p>
        <button type="button" onClick={addNote} disabled={busy || !note.trim()}
          className="mt-2 rounded bg-ink px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? 'שומר…' : 'הוספת הערה'}
        </button>
      </div>

      <div className="border-t border-line pt-4">
        <p className="text-xs leading-relaxed text-ink-muted">אנונימיזציה מסירה פרטים אישיים לצמיתות ומשאירה נתון סטטיסטי. מחיקה מסתירה את הפנייה עד למחיקה הסופית לפי מדיניות השמירה.</p>
        <div className="mt-2 flex flex-wrap gap-3">
          <button type="button" disabled={busy} onClick={anonymize} className="text-sm font-semibold text-warning hover:underline disabled:opacity-50">הסרת פרטים אישיים</button>
          <button type="button" disabled={busy} onClick={remove} className="text-sm font-semibold text-danger hover:underline disabled:opacity-50">מחיקת הפנייה</button>
        </div>
      </div>
    </div>
  );
}
