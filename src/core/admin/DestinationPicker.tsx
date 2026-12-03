'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdmin } from './AdminProvider';
import { Icon } from './icons';

interface DestinationOption {
  value: string;
  label: string;
  detail: string;
  kind: 'page' | 'content' | 'section' | 'contact';
  status?: string;
}

const KIND_ORDER: Array<DestinationOption['kind']> = ['page', 'content', 'section', 'contact'];
const KIND_LABELS: Record<DestinationOption['kind'], string> = {
  page: 'דפים קבועים באתר',
  content: 'דפי תוכן',
  section: 'מקטע בתוך הדף',
  contact: 'פעולות יצירת קשר',
};

export function DestinationPicker({
  value,
  onChange,
  id,
  required,
  describedBy,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  required?: boolean;
  describedBy?: string;
  /** The accessible name, when no <label htmlFor={id}> names the picker. */
  label?: string;
}) {
  const { request } = useAdmin();
  const [chosenMode, setChosenMode] = useState<'choose' | 'custom' | null>(null);
  const [options, setOptions] = useState<DestinationOption[]>([]);
  const [search, setSearch] = useState('');
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (needle = '') => {
    setLoading(true);
    const result = await request<{ options: DestinationOption[]; total: number }>(
      `/api/admin/v1/options?kind=destinations&search=${encodeURIComponent(needle)}&limit=100`,
    );
    if (result.ok && result.data) {
      setOptions(result.data.options);
      setTotal(result.data.total);
    }
    setLoading(false);
  }, [request]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { void load(); });
    return () => window.cancelAnimationFrame(frame);
  }, [load]);

  const currentKnown = options.some((option) => option.value === value);
  // A saved value such as `tel:…` looks external, but it is a named action in
  // the list — so show it where the person can recognise it, until they
  // deliberately switch to the custom field.
  const mode = chosenMode
    ?? (!value || value.startsWith('/') || value.startsWith('#') || currentKnown ? 'choose' : 'custom');

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="סוג יעד">
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'choose'}
          onClick={() => setChosenMode('choose')}
          className={`rounded border px-3 py-1.5 text-sm ${mode === 'choose' ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line-strong text-ink-soft'}`}
        >
          בחירה מדפי האתר
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'custom'}
          onClick={() => setChosenMode('custom')}
          className={`rounded border px-3 py-1.5 text-sm ${mode === 'custom' ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line-strong text-ink-soft'}`}
        >
          כתובת מותאמת או חיצונית
        </button>
      </div>

      {mode === 'choose' ? (
        <div className="rounded border border-line bg-surface-alt p-3">
          <label className="relative block">
            <span className="sr-only">חיפוש יעד</span>
            <span className="absolute start-3 top-2.5 text-ink-muted"><Icon name="search" size={16} /></span>
            <input
              value={search}
              onChange={(event) => {
                const next = event.target.value;
                setSearch(next);
                void load(next);
              }}
              placeholder="חיפוש לפי שם הדף או התוכן"
              className="w-full rounded border border-line-strong bg-surface py-2 pe-3 ps-9 text-sm"
            />
          </label>
          <select
            id={id}
            aria-label={label}
            required={required}
            aria-describedby={describedBy}
            value={currentKnown ? value : ''}
            onChange={(event) => onChange(event.target.value)}
            className="mt-2 w-full rounded border border-line-strong bg-surface px-3 py-2 text-sm"
          >
            <option value="">{loading ? 'טוען יעדים…' : 'בחר יעד לפי שם'}</option>
            {KIND_ORDER.filter((kind) => options.some((option) => option.kind === kind)).map((kind) => (
              <optgroup key={kind} label={KIND_LABELS[kind]}>
                {options.filter((option) => option.kind === kind).map((option) => (
                  <option key={`${option.kind}:${option.value}`} value={option.value}>
                    {option.label} – {option.detail}{option.status === 'draft' ? ' (טיוטה)' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {value && !currentKnown ? (
            <p className="mt-2 text-xs text-warning">
              היעד הנוכחי אינו ברשימה או שטרם נטען. הוא נשמר ולא יימחק: <span dir="ltr" className="num">{value}</span>
            </p>
          ) : null}
          {total > options.length ? <p className="mt-1 text-xs text-ink-muted">הקלד בחיפוש כדי לאתר יעד נוסף מתוך {total} יעדים.</p> : null}
        </div>
      ) : (
        <div>
          <input
            id={id}
            aria-label={label}
            required={required}
            aria-describedby={describedBy}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="https://example.com או #contact"
            dir="ltr"
            className="w-full rounded border border-line-strong bg-surface px-3 py-2 text-start text-sm"
          />
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            כתובת מלאה (URL), קישור למקטע כמו <span dir="ltr" className="num">#contact</span>, חיוג או מייל. לדף קיים באתר עדיף להשתמש בבחירה למעלה.
          </p>
        </div>
      )}
    </div>
  );
}
