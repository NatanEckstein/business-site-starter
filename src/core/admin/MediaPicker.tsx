'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAdmin } from './AdminProvider';
import { Icon } from './icons';
import { FilePicker } from './ui';
import { ImagePurposeFields } from './ImagePurposeFields';
import { altTextError, missingAltText, type ImagePurpose } from '@core/media/alt';
import { adminUploadProblem, ADMIN_UPLOAD_LIMIT_LABEL } from '@core/media/limits';

interface MediaItem {
  id: string; url: string; alt: string; decorative: boolean; caption: string;
  width: number | null; height: number | null; originalName: string; mimeType: string; size: number;
}

const PAGE_SIZE = 48;

export function MediaPicker({ value, multiple, maxItems, sizeHint, accept, onChange }: {
  value: string | string[] | null;
  multiple?: boolean;
  maxItems?: number;
  sizeHint?: string;
  accept?: string[];
  onChange: (value: string | string[] | null) => void;
}) {
  const selected = useMemo(() => (multiple ? (Array.isArray(value) ? value : []) : value ? [value as string] : []), [multiple, value]);
  const [open, setOpen] = useState(false);
  const [known, setKnown] = useState<MediaItem[]>([]);
  const { request, toast } = useAdmin();

  const loadSelected = useCallback(async () => {
    const missing = selected.filter((id) => !known.some((item) => item.id === id));
    if (!missing.length) return;
    const results = await Promise.all(missing.map((id) => request<{ item: MediaItem }>(`/api/admin/v1/media/${id}`)));
    const found = results.flatMap((result) => result.ok && result.data ? [result.data.item] : []);
    if (found.length) setKnown((current) => [...current, ...found.filter((item) => !current.some((old) => old.id === item.id))]);
  }, [known, request, selected]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { void loadSelected(); });
    return () => window.cancelAnimationFrame(frame);
  }, [loadSelected]);

  const byId = new Map(known.map((item) => [item.id, item]));

  function pick(item: MediaItem) {
    setKnown((current) => current.some((old) => old.id === item.id) ? current : [...current, item]);
    if (!multiple) {
      onChange(item.id);
      setOpen(false);
      return;
    }
    if (selected.includes(item.id)) onChange(selected.filter((id) => id !== item.id));
    else if (maxItems && selected.length >= maxItems) toast(`אפשר לבחור עד ${maxItems} קבצים.`, 'error');
    else onChange([...selected, item.id]);
  }

  const imagesOnly = !accept || accept.every((type) => type.startsWith('image/'));

  return (
    <div className="mt-1.5">
      {sizeHint ? <p className="mb-2 text-sm text-ink-muted">{sizeHint}</p> : null}
      <div className="flex flex-wrap items-start gap-3">
        {selected.map((id) => {
          const item = byId.get(id);
          const image = item?.mimeType.startsWith('image/');
          return (
            <figure key={id} className="relative w-36 overflow-hidden rounded-lg border border-line bg-surface-alt">
              {item && image ? (
                // The caption under it names the image.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.url} alt="" className="h-24 w-full object-cover" />
              ) : (
                <div className="flex h-24 flex-col items-center justify-center gap-1 text-xs text-ink-muted">
                  <Icon name={item ? 'document' : 'question'} size={24} />
                  {item ? fileType(item.mimeType) : 'טוען קובץ…'}
                </div>
              )}
              <figcaption className="px-2 py-1 text-[11px] text-ink-muted">
                <span className="block truncate">{item?.alt || item?.originalName || 'טוען פרטי קובץ…'}</span>
                {item ? <AltStatus item={item} /> : null}
              </figcaption>
              <button type="button" onClick={() => multiple ? onChange(selected.filter((entryId) => entryId !== id)) : onChange(null)}
                className="absolute end-1 top-1 rounded bg-ink/70 p-1 text-white hover:bg-danger"
                aria-label="הסרת הקובץ">
                <Icon name="close" size={13} />
              </button>
            </figure>
          );
        })}
        <button type="button" onClick={() => setOpen(true)}
          className="flex h-[7.25rem] w-36 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong text-sm text-ink-muted hover:border-brand-400 hover:text-brand-700">
          <Icon name={imagesOnly ? 'image' : 'document'} size={22} />
          {selected.length === 0 ? (imagesOnly ? 'בחירת תמונה' : 'בחירת קובץ') : 'הוספה'}
        </button>
      </div>
      {open ? (
        <MediaDialog
          selected={selected}
          accept={accept}
          onPick={pick}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

function MediaDialog({ selected, accept, onPick, onClose }: {
  selected: string[];
  accept?: string[];
  onPick: (item: MediaItem) => void;
  onClose: () => void;
}) {
  const { request, toast } = useAdmin();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [purpose, setPurpose] = useState<ImagePurpose>('meaningful');
  const [alt, setAlt] = useState('');
  const [altError, setAltError] = useState('');
  const altInput = useRef<HTMLInputElement>(null);
  const imagesAllowed = !accept?.length || accept.some((type) => type.startsWith('image/'));
  const documentsAllowed = !accept?.length || accept.some((type) => !type.startsWith('image/'));

  const load = useCallback(async () => {
    const params = new URLSearchParams({ search, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
    if (accept?.length && accept.every((type) => type.startsWith('image/'))) params.set('kind', 'image');
    else if (accept?.length && accept.every((type) => !type.startsWith('image/'))) params.set('kind', 'document');
    const result = await request<{ items: MediaItem[]; total: number }>(`/api/admin/v1/media?${params}`);
    if (result.ok && result.data) {
      setItems(result.data.items);
      setTotal(result.data.total);
    } else {
      toast(result.error?.message ?? 'טעינת הקבצים נכשלה.', 'error');
    }
  }, [accept, page, request, search, toast]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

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
      // Through `request`: an answer that is not JSON, or none, is reported.
      const result = await request<{ item: MediaItem }>('/api/admin/v1/media', { method: 'POST', body });
      const item = result.data?.item;
      if (!result.ok || !item) {
        toast(result.error?.message ?? 'ההעלאה נכשלה.', 'error');
        return;
      }
      setAlt('');
      setPurpose('meaningful');
      setAltError('');
      onPick(item);
      await load();
      toast(image ? 'התמונה הועלתה ונבחרה.' : 'המסמך הועלה ונבחר.', 'success');
    } finally {
      setUploading(false);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label="ספריית מדיה">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-lg bg-surface shadow-lg">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <div><h2 className="text-lg font-semibold">בחירה מספריית המדיה</h2><p className="text-xs text-ink-muted">החיפוש מתבצע בכל הספרייה, לא רק בקבצים המוצגים.</p></div>
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }}
            placeholder="חיפוש לפי שם, תיאור או כיתוב" className="ms-auto w-64 rounded border border-line-strong px-3 py-2 text-sm" />
          <button type="button" onClick={onClose} className="rounded p-2 text-ink-muted hover:bg-surface-alt" aria-label="סגירה"><Icon name="close" size={18} /></button>
        </div>

        <div className="max-h-[45vh] overflow-y-auto border-b border-line bg-surface-alt p-4">
          {imagesAllowed ? (
            <ImagePurposeFields
              id="picker"
              purpose={purpose}
              onPurpose={(value) => { setPurpose(value); setAltError(''); }}
              alt={alt}
              onAlt={(value) => { setAlt(value); setAltError(''); }}
              error={altError}
              altRef={altInput}
              documentsToo={documentsAllowed}
            />
          ) : null}
          <div className={imagesAllowed ? 'mt-4' : ''}>
            <FilePicker
              id="picker-upload"
              accept={accept?.join(',') ?? 'image/*,application/pdf'}
              disabled={uploading}
              label={uploading ? 'מעלה…' : 'העלאת קובץ חדש'}
              hint={`קובץ עד ${ADMIN_UPLOAD_LIMIT_LABEL}.`}
              onFile={(file) => { void upload(file); }}
            />
          </div>
          {uploading ? <p role="status" className="mt-2 text-sm font-semibold text-brand-700">מעלה ובודק את הקובץ… אין ללחוץ שוב.</p> : null}
        </div>

        {/* Rows as tall as their tiles: in a box of fixed height, plain auto rows shrink and cut the names off. */}
        <div className="grid flex-1 auto-rows-max gap-3 overflow-y-auto p-4 sm:grid-cols-3 lg:grid-cols-5">
          {items.map((item) => {
            const active = selected.includes(item.id);
            const image = item.mimeType.startsWith('image/');
            return (
              <button key={item.id} type="button" onClick={() => onPick(item)} aria-pressed={active}
                className={`overflow-hidden rounded-lg border text-start ${active ? 'border-brand-600 ring-2 ring-brand-200' : 'border-line hover:border-brand-400'}`}>
                {image ? (
                  // The text under it names the image.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.url} alt="" className="h-28 w-full bg-surface-alt object-cover" loading="lazy" />
                ) : (
                  <span className="flex h-28 flex-col items-center justify-center gap-1 bg-surface-alt text-xs text-ink-muted"><Icon name="document" size={28} />{fileType(item.mimeType)}</span>
                )}
                <span className="block truncate px-2 py-1 text-xs text-ink">{item.alt || item.originalName}</span>
                <span className="block px-2 pb-1 text-[10px] text-ink-muted">
                  <span className="num">{Math.round(item.size / 1024)}KB</span> <AltStatus item={item} />
                </span>
              </button>
            );
          })}
          {items.length === 0 ? <p className="col-span-full py-10 text-center text-ink-muted">לא נמצאו קבצים מתאימים.</p> : null}
        </div>

        {pageCount > 1 ? (
          <div className="flex items-center justify-center gap-3 border-t border-line p-3">
            <button type="button" disabled={page === 0} onClick={() => setPage((current) => current - 1)} className="rounded border border-line-strong px-3 py-1.5 text-sm disabled:opacity-40">הקודם</button>
            <span className="num text-xs text-ink-muted">עמוד {page + 1} מתוך {pageCount}</span>
            <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage((current) => current + 1)} className="rounded border border-line-strong px-3 py-1.5 text-sm disabled:opacity-40">הבא</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Whether an image has its description, said where it is chosen. Decorative is
 * a choice, not a gap, so only a missing description is marked.
 */
function AltStatus({ item }: { item: MediaItem }) {
  if (missingAltText(item)) return <span className="font-semibold text-ink">חסר תיאור חלופי</span>;
  if (item.mimeType.startsWith('image/') && item.decorative) return <span>תמונה קישוטית</span>;
  return null;
}

function fileType(mime: string): string {
  if (mime === 'application/pdf') return 'מסמך PDF';
  if (mime.startsWith('image/')) return 'תמונה';
  return 'קובץ';
}
