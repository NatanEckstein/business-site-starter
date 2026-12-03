'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAdmin } from './AdminProvider';
import { EmptyState, Badge, FilePicker } from './ui';
import { Icon } from './icons';
import { ImagePurposeFields } from './ImagePurposeFields';
import { altTextError, missingAltText, purposeOf, type ImagePurpose } from '@core/media/alt';
import { adminUploadProblem, ADMIN_UPLOAD_LIMIT_LABEL } from '@core/media/limits';

export interface MediaRow {
  id: string; url: string; alt: string; decorative: boolean; caption: string; folder?: string;
  width: number | null; height: number | null; size: number;
  originalName: string; mimeType: string; createdAt: string;
}
interface Usage { id: string; type: string; title: string }
const PAGE_SIZE = 48;

export function MediaLibrary({ items, total: initialTotal }: { items: MediaRow[]; total: number }) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [rows, setRows] = useState(items);
  const [total, setTotal] = useState(initialTotal);
  const [selected, setSelected] = useState<{ row: MediaRow; usage: Usage[] } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [purpose, setPurpose] = useState<ImagePurpose>('meaningful');
  const [alt, setAlt] = useState('');
  const [altError, setAltError] = useState('');
  const altInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'all' | 'image' | 'document'>('all');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const params = new URLSearchParams({ search, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
      if (kind !== 'all') params.set('kind', kind);
      const result = await request<{ items: MediaRow[]; total: number }>(`/api/admin/v1/media?${params}`);
      if (result.ok && result.data) {
        setRows(result.data.items);
        setTotal(result.data.total);
      } else {
        toast(result.error?.message ?? 'טעינת הקבצים נכשלה.', 'error');
      }
      setLoading(false);
    }, search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [kind, page, request, search, toast]);

  async function upload(file: File) {
    // Before anything is sent: the platform would refuse it, after the wait.
    const tooLarge = adminUploadProblem(file.size);
    if (tooLarge) {
      toast(tooLarge, 'error');
      return;
    }
    const image = file.type.startsWith('image/');
    const problem = image ? altTextError(purpose, alt) : '';
    if (problem) {
      setAltError(problem);
      altInput.current?.focus();
      return;
    }
    setUploading(true);
    const decorative = image && purpose === 'decorative';
    const body = new FormData();
    body.set('file', file);
    body.set('alt', decorative ? '' : alt.trim());
    body.set('decorative', String(decorative));
    try {
      // Through `request`, like every other write: a reply that is not JSON —
      // a platform's "payload too large", a timeout page — or no reply at all
      // is said out loud, where it used to leave the button silent.
      const result = await request<{ item: MediaRow }>('/api/admin/v1/media', { method: 'POST', body });
      const item = result.data?.item;
      if (!result.ok || !item) {
        toast(result.error?.message ?? 'ההעלאה נכשלה.', 'error');
        return;
      }
      setRows((current) => [item, ...current].slice(0, PAGE_SIZE));
      setTotal((current) => current + 1);
      setAlt('');
      setPurpose('meaningful');
      setAltError('');
      toast(image ? 'התמונה הועלתה.' : 'המסמך הועלה.', 'success');
      router.refresh();
    } finally {
      setUploading(false);
    }
  }

  async function openDetails(row: MediaRow) {
    const result = await request<{ item: MediaRow; usage: Usage[] }>(`/api/admin/v1/media/${row.id}`);
    setSelected({ row: result.ok && result.data ? result.data.item : row, usage: result.data?.usage ?? [] });
  }

  async function saveDetails(row: MediaRow, patch: MediaPatch) {
    const result = await request<{ item: MediaRow }>(`/api/admin/v1/media/${row.id}`, {
      method: 'PATCH', body: JSON.stringify(patch),
    });
    if (result.ok && result.data) {
      setRows((current) => current.map((item) => item.id === row.id ? result.data!.item : item));
      setSelected(null);
      toast('פרטי הקובץ נשמרו.', 'success');
      router.refresh();
    } else toast(result.error?.message ?? 'השמירה נכשלה.', 'error');
  }

  async function remove(row: MediaRow, usage: Usage[]) {
    const effect = usage.length
      ? `הקובץ נמצא בשימוש ב-${usage.length} פריטים: ${usage.slice(0, 4).map((item) => item.title).join(', ')}${usage.length > 4 ? ' ועוד' : ''}. מחיקה תגרום לו להיעלם מהם.`
      : 'המערכת לא מצאה שימוש בקובץ בתוכן.';
    if (!window.confirm(`${effect}\n\nלמחוק את הקובץ לצמיתות?`)) return;
    const result = await request(`/api/admin/v1/media/${row.id}`, { method: 'DELETE' });
    if (result.ok) {
      setRows((current) => current.filter((item) => item.id !== row.id));
      setTotal((current) => Math.max(0, current - 1));
      setSelected(null);
      toast('הקובץ נמחק לצמיתות.', 'success');
      router.refresh();
    } else toast(result.error?.message ?? 'המחיקה נכשלה.', 'error');
  }

  const shown = rows;
  // A decorative image has no description on purpose; only a missing one is reported.
  const missingAlt = rows.filter(missingAltText).length;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <div className="mb-5 rounded-lg border border-line bg-surface p-5">
        <ImagePurposeFields
          id="media"
          purpose={purpose}
          onPurpose={(value) => { setPurpose(value); setAltError(''); }}
          alt={alt}
          onAlt={(value) => { setAlt(value); setAltError(''); }}
          error={altError}
          altRef={altInput}
          documentsToo
        />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <FilePicker
            id="media-upload"
            accept="image/*,application/pdf"
            disabled={uploading}
            label={uploading ? 'מעלה…' : 'בחירת קובץ להעלאה'}
            hint={`תמונה או PDF, עד ${ADMIN_UPLOAD_LIMIT_LABEL}.`}
            onFile={(file) => { void upload(file); }}
          />
        </div>
        {uploading ? <p role="status" className="mt-2 font-semibold text-brand-700">מעלה ובודק את הקובץ… אין ללחוץ שוב.</p> : null}
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }}
          aria-label="חיפוש בספריית המדיה" placeholder="חיפוש בכל ספריית המדיה" className="w-64 rounded border border-line-strong px-3 py-2 text-sm" />
        <select aria-label="סוג הקובץ" value={kind} onChange={(event) => { setKind(event.target.value as typeof kind); setPage(0); }} className="rounded border border-line-strong px-3 py-2 text-sm">
          <option value="all">כל סוגי הקבצים</option><option value="image">תמונות</option><option value="document">מסמכים</option>
        </select>
        <span className="num ms-auto self-center text-sm text-ink-muted">{loading ? 'טוען…' : `${total} קבצים`}</span>
      </div>

      {missingAlt > 0 ? (
        <p className="mb-4 rounded border border-warning/30 bg-warning/5 px-4 py-3 text-sm">
          <span className="num font-semibold">{missingAlt}</span> תמונות בעמוד זה עדיין בלי תיאור חלופי.
          פתחו כל אחת ובחרו: לכתוב תיאור, או לסמן אותה כתמונה קישוטית.
        </p>
      ) : null}

      {shown.length === 0 && !loading ? (
        <EmptyState title="לא נמצאו קבצים" body={search ? 'נסה חיפוש אחר.' : 'העלה כאן תמונות ומסמכים לשימוש באתר.'} icon={<Icon name="image" size={28} />} />
      ) : (
        <ul className={`grid gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {shown.map((row) => {
            const image = row.mimeType.startsWith('image/');
            return (
              <li key={row.id}>
                <button type="button" onClick={() => void openDetails(row)}
                  className="w-full overflow-hidden rounded-lg border border-line bg-surface text-start hover:border-brand-400">
                  {image ? (
                    // The text under it names the file; here the picture only illustrates it.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={row.url} alt="" loading="lazy" className="h-32 w-full bg-surface-alt object-cover" />
                  ) : (
                    <span className="flex h-32 flex-col items-center justify-center gap-2 bg-surface-alt text-ink-muted"><Icon name="document" size={34} /><span className="text-xs">מסמך PDF</span></span>
                  )}
                  <span className="block px-3 py-2">
                    <span className="block truncate text-sm text-ink">{row.alt || row.originalName}</span>
                    <span className="num mt-0.5 block text-xs text-ink-muted" dir="ltr">
                      {image && row.width && row.height ? `${row.width}×${row.height} · ` : ''}{Math.round(row.size / 1024)}KB · {row.mimeType}
                    </span>
                    {missingAltText(row) ? <Badge tone="warning">חסר תיאור חלופי</Badge> : null}
                    {image && row.decorative ? <Badge>תמונה קישוטית</Badge> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {pageCount > 1 ? (
        <nav className="mt-5 flex items-center justify-center gap-3" aria-label="עמודי מדיה">
          <button type="button" disabled={page === 0 || loading} onClick={() => setPage((current) => current - 1)} className="rounded border border-line-strong px-3 py-2 text-sm disabled:opacity-40">הקודם</button>
          <span className="num text-sm text-ink-muted">עמוד {page + 1} מתוך {pageCount}</span>
          <button type="button" disabled={page + 1 >= pageCount || loading} onClick={() => setPage((current) => current + 1)} className="rounded border border-line-strong px-3 py-2 text-sm disabled:opacity-40">הבא</button>
        </nav>
      ) : null}

      {selected ? <MediaDetails row={selected.row} usage={selected.usage} onClose={() => setSelected(null)} onSave={saveDetails} onDelete={remove} /> : null}
    </>
  );
}

type MediaPatch = { alt: string; decorative: boolean; caption: string; folder: string };

function MediaDetails({ row, usage, onClose, onSave, onDelete }: {
  row: MediaRow; usage: Usage[]; onClose: () => void;
  onSave: (row: MediaRow, patch: MediaPatch) => Promise<void>;
  onDelete: (row: MediaRow, usage: Usage[]) => Promise<void>;
}) {
  const { toast } = useAdmin();
  const [purpose, setPurpose] = useState<ImagePurpose>(purposeOf(row));
  const [alt, setAlt] = useState(row.alt);
  const [altError, setAltError] = useState('');
  const altInput = useRef<HTMLInputElement>(null);
  const [caption, setCaption] = useState(row.caption);
  const [folder, setFolder] = useState(row.folder ?? '');
  const image = row.mimeType.startsWith('image/');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label="פרטי קובץ">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg bg-surface p-5 shadow-lg">
        <div className="mb-4 flex items-start justify-between gap-3"><h2 className="text-lg font-semibold">{image ? 'פרטי התמונה' : 'פרטי המסמך'}</h2><button type="button" onClick={onClose} aria-label="סגירה"><Icon name="close" size={18} /></button></div>
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={row.url} alt={purpose === 'decorative' ? '' : alt} className="mb-4 max-h-56 w-full rounded bg-surface-alt object-contain" />
        ) : <div className="mb-4 flex h-32 items-center justify-center rounded bg-surface-alt text-ink-muted"><Icon name="document" size={42} /></div>}

        <div className="space-y-3">
          {image ? (
            <ImagePurposeFields
              id={`media-${row.id}`}
              purpose={purpose}
              onPurpose={(value) => { setPurpose(value); setAltError(''); }}
              alt={alt}
              onAlt={(value) => { setAlt(value); setAltError(''); }}
              error={altError}
              altRef={altInput}
            />
          ) : null}
          <label className="block text-sm font-medium">{image ? 'כיתוב מוצג' : 'שם תצוגה למסמך'} (אופציונלי)<input value={caption} onChange={(event) => setCaption(event.target.value)} className="mt-1 w-full rounded border border-line-strong px-3 py-2 font-normal" /></label>
          <label className="block text-sm font-medium">תיקייה פנימית (אופציונלי)<input value={folder} onChange={(event) => setFolder(event.target.value)} className="mt-1 w-full rounded border border-line-strong px-3 py-2 font-normal" /></label>
          <dl className="grid grid-cols-[8rem_1fr] gap-1 text-xs text-ink-muted"><dt>שם מקורי</dt><dd dir="ltr" className="truncate">{row.originalName}</dd><dt>סוג וגודל</dt><dd dir="ltr">{row.mimeType} · {Math.round(row.size / 1024)}KB</dd>{image && row.width && row.height ? <><dt>מידות</dt><dd dir="ltr">{row.width}×{row.height}</dd></> : null}</dl>
          <div className="rounded border border-line bg-surface-alt p-3">
            <p className="text-sm font-semibold">שימוש בקובץ</p>
            {usage.length ? (
              <ul className="mt-1 list-disc ps-5 text-sm text-ink-muted">
                {usage.map((item) => (
                  <li key={item.id}>
                    <a href={`/admin/content/${item.type}/${item.id}`} target="_blank" rel="noopener noreferrer"
                      className="font-medium text-brand-700 underline hover:text-brand-800">
                      {item.title || 'ללא כותרת'}
                    </a>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-sm text-ink-muted">לא נמצא שימוש בתוכן. ייתכן שהקובץ מקושר מהגדרות האתר או שעדיין אינו בשימוש.</p>}
          </div>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(row.url);
                toast('כתובת הקובץ הועתקה.', 'success');
              } catch {
                toast('ההעתקה נכשלה. אפשר לסמן את הכתובת ולהעתיק ידנית.', 'error');
              }
            }}
            className="inline-flex items-center gap-1 rounded border border-line-strong px-3 py-2 text-sm"
          >
            <Icon name="link" size={14} /> העתקת כתובת הקובץ (URL)
          </button>
          <p className="num break-all text-xs text-ink-muted" dir="ltr">{row.url}</p>
        </div>

        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const problem = image ? altTextError(purpose, alt) : '';
              if (problem) {
                setAltError(problem);
                altInput.current?.focus();
                return;
              }
              void onSave(row, { alt, decorative: image && purpose === 'decorative', caption, folder });
            }}
            className="rounded bg-brand-600 px-4 py-2 text-sm font-semibold text-white"
          >
            שמירה
          </button>
          <button type="button" onClick={onClose} className="rounded border border-line-strong px-4 py-2 text-sm font-semibold">ביטול</button>
          <button type="button" onClick={() => void onDelete(row, usage)} className="ms-auto rounded px-3 py-2 text-sm font-semibold text-danger hover:bg-danger/10">מחיקה</button>
        </div>
      </div>
    </div>
  );
}
