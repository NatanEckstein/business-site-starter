'use client';

import { useId, useState } from 'react';
import type { Field } from '@core/content/fields';
import { defaultValueFor } from '@core/content/fields';
import { Icon, ADMIN_ICON_NAMES } from './icons';
import { DestinationPicker } from './DestinationPicker';
import { RichTextEditor } from './RichTextEditor';
import { FieldHelp, LengthMeter } from './ui';
import { liveFieldError } from './validation';
import { MediaPicker } from './MediaPicker';
import { RelationPicker } from './RelationPicker';

/**
 * ONE WIDGET PER FIELD KIND.
 *
 * Everything the person editing sees — the label, the hint, the counter, the
 * error — comes from the field definition. That is the whole point: adding a
 * field to a content type produces a properly explained input here, with no
 * form code to write.
 */

export interface FieldInputProps {
  field: Field;
  value: unknown;
  onChange: (value: unknown) => void;
  errors: Record<string, string>;
  /** Dotted path for nested fields, used to look up errors. */
  path?: string;
  /** All sibling values, for `showWhen`. */
  siblings?: Record<string, unknown>;
}

const WIDTH_CLASS: Record<string, string> = {
  full: 'sm:col-span-2',
  half: 'sm:col-span-1',
  third: 'sm:col-span-1',
};

export function FieldInput({ field, value, onChange, errors, path, siblings }: FieldInputProps) {
  const reactId = useId();
  const key = path ? `${path}.${field.name}` : field.name;
  const id = `f-${reactId}`;
  const error = errors[key];
  const rawValue = String(value ?? '');
  const liveError = liveFieldError(field, rawValue);
  const helpId = field.help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const liveErrorId = liveError ? `${id}-live-error` : undefined;
  const describedBy = [helpId, errorId, liveErrorId].filter(Boolean).join(' ') || undefined;

  if (field.hidden) return null;
  if (field.showWhen && siblings) {
    const current = siblings[field.showWhen.field];
    if (!field.showWhen.equals.includes(current as string)) return null;
  }

  // A field's border is what shows it is a field: 3:1 against the page (WCAG 1.4.11).
  const inputClass = `w-full rounded border bg-surface px-3 py-2 text-[0.95rem] text-ink transition-colors placeholder:text-ink-muted ${
    error || liveError ? 'border-danger' : 'border-ink-muted focus:border-brand-500'
  } ${'ltr' in field && field.ltr ? '[direction:ltr] text-start' : ''}`;

  const label = (
    <label id={`${id}-label`} htmlFor={id} className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-ink">
      <span>
        {field.label}
        {field.required ? <span className="text-danger" aria-hidden> *</span> : null}
      </span>
      {'recommendedLength' in field && field.recommendedLength ? (
        <LengthMeter value={String(value ?? '')} min={field.recommendedLength.min} max={field.recommendedLength.max} />
      ) : null}
    </label>
  );

  const messages = (
    <>
      {field.help ? <FieldHelp id={helpId}>{field.help}</FieldHelp> : null}
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-sm font-medium text-danger">{error}</p>
      ) : liveError ? (
        <p id={liveErrorId} role="alert" className="mt-1.5 text-sm font-medium text-danger">{liveError}</p>
      ) : null}
    </>
  );

  const wrap = (input: React.ReactNode) => (
    <div className={WIDTH_CLASS[field.width ?? 'full'] ?? 'sm:col-span-2'}>
      {label}
      {input}
      {messages}
    </div>
  );

  switch (field.kind) {
    case 'richtext':
      return wrap(
        <RichTextEditor
          id={id}
          rows={field.rows ?? 14}
          value={String(value ?? '')}
          onChange={onChange}
          placeholder={field.placeholder}
          invalid={Boolean(error)}
          describedBy={describedBy}
        />,
      );

    case 'textarea':
      return wrap(
        <textarea
          id={id}
          rows={field.rows ?? 3}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={inputClass}
        />,
      );

    case 'number':
      return wrap(
        <div className="flex items-center gap-2">
          <input
            id={id}
            type="number"
            value={value === null || value === undefined ? '' : String(value)}
            min={field.min}
            max={field.max}
            step={field.step ?? (field.integer ? 1 : 'any')}
            onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            className={`${inputClass} [direction:ltr] text-start`}
          />
          {field.unit ? <span className="shrink-0 text-sm text-ink-muted">{field.unit}</span> : null}
        </div>,
      );

    case 'boolean':
      return (
        <div className={WIDTH_CLASS[field.width ?? 'full'] ?? 'sm:col-span-2'}>
          <label htmlFor={id} className="flex cursor-pointer items-center gap-3">
            <input
              id={id}
              type="checkbox"
              checked={Boolean(value)}
              onChange={(e) => onChange(e.target.checked)}
              aria-describedby={describedBy}
              className="h-4 w-4 rounded border-line-strong accent-brand-600"
            />
            <span className="text-sm font-medium text-ink">{field.label}</span>
            <span className="text-xs text-ink-muted">
              {value ? (field.onLabel ?? 'פעיל') : (field.offLabel ?? 'כבוי')}
            </span>
          </label>
          {messages}
        </div>
      );

    case 'select':
      if (field.inline && field.options.length <= 4) {
        return (
          <div className={WIDTH_CLASS[field.width ?? 'full'] ?? 'sm:col-span-2'}>
            {label}
            <div role="radiogroup" aria-labelledby={`${id}-label`} className="flex flex-wrap gap-2">
              {field.options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={value === option.value}
                  onClick={() => onChange(option.value)}
                  className={`rounded border px-3.5 py-2 text-sm font-medium transition-colors ${
                    value === option.value
                      ? 'border-brand-600 bg-brand-50 text-brand-800'
                      : 'border-line-strong text-ink-soft hover:border-brand-400'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {messages}
          </div>
        );
      }
      return wrap(
        <select
          id={id}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={inputClass}
        >
          <option value="">בחר…</option>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>,
      );

    case 'multiselect': {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className={WIDTH_CLASS[field.width ?? 'full'] ?? 'sm:col-span-2'}>
          {label}
          <div className="flex flex-wrap gap-2">
            {field.options.map((option) => {
              const active = selected.includes(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    onChange(active ? selected.filter((v) => v !== option.value) : [...selected, option.value])
                  }
                  className={`rounded-pill border px-3 py-1.5 text-sm transition-colors ${
                    active ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-soft hover:border-brand-400'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          {messages}
        </div>
      );
    }

    case 'date':
      return wrap(
        <input
          id={id}
          type={field.withTime ? 'datetime-local' : 'date'}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={describedBy}
          className={`${inputClass} [direction:ltr] text-start`}
        />,
      );

    case 'media':
    case 'gallery':
      return (
        <div className="sm:col-span-2">
          {label}
          <MediaPicker
            value={value as string | string[] | null}
            multiple={field.kind === 'gallery'}
            maxItems={field.maxItems}
            sizeHint={field.sizeHint}
            accept={field.accept}
            onChange={onChange}
          />
          {messages}
        </div>
      );

    case 'relation':
      return (
        <div className="sm:col-span-2">
          {label}
          <RelationPicker
            type={field.to}
            value={value as string | string[] | null}
            many={Boolean(field.many)}
            maxItems={field.maxItems}
            onChange={onChange}
          />
          {messages}
        </div>
      );

    case 'link': {
      const link = (value ?? { label: '', href: '' }) as { label?: string; href?: string };
      return (
        <div className="sm:col-span-2">
          {label}
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              id={id}
              value={link.label ?? ''}
              placeholder="טקסט הקישור"
              onChange={(e) => onChange({ ...link, label: e.target.value })}
              className={inputClass}
            />
            <DestinationPicker
              value={link.href ?? ''}
              onChange={(href) => onChange({ ...link, href })}
              label={`${field.label}: לאן הקישור מוביל`}
            />
          </div>
          {messages}
        </div>
      );
    }

    case 'destination':
      return wrap(
        <DestinationPicker
          id={id}
          value={String(value ?? '')}
          onChange={onChange}
          required={field.required}
          describedBy={describedBy}
        />,
      );

    case 'icon':
      return wrap(
        <IconPicker value={String(value ?? '')} onChange={onChange} />,
      );

    case 'group': {
      const groupValue = (value ?? {}) as Record<string, unknown>;
      return (
        <fieldset className="sm:col-span-2 rounded-lg border border-line p-4">
          <legend className="px-1.5 text-sm font-semibold text-ink">{field.label}</legend>
          {field.help ? <FieldHelp>{field.help}</FieldHelp> : null}
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {field.of.map((child) => (
              <FieldInput
                key={child.name}
                field={child}
                value={groupValue[child.name] ?? defaultValueFor(child)}
                onChange={(next) => onChange({ ...groupValue, [child.name]: next })}
                errors={errors}
                path={key}
                siblings={groupValue}
              />
            ))}
          </div>
        </fieldset>
      );
    }

    case 'list':
      return (
        <div className="sm:col-span-2">
          {label}
          {field.help ? <FieldHelp>{field.help}</FieldHelp> : null}
          <RepeatableList
            field={field}
            items={Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []}
            onChange={onChange}
            errors={errors}
            path={key}
          />
          {error ? <p id={errorId} role="alert" className="mt-1.5 text-sm font-medium text-danger">{error}</p> : null}
        </div>
      );

    case 'json':
      return wrap(
        <details className="rounded border border-warning/30 bg-warning/5 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-ink">הגדרה מתקדמת (JSON)</summary>
          <p className="my-2 text-xs leading-relaxed text-ink-muted">
            זהו מבנה נתונים למערכות ולתצוגות מיוחדות. שינוי לא תקין עלול לשבור את החלק שמשתמש בו; אם אינך יודע בדיוק מה נדרש, השאר אותו ללא שינוי.
          </p>
          <JsonEditor
            id={id}
            value={value}
            onChange={onChange}
            describedBy={describedBy}
            inputClass={inputClass}
          />
        </details>,
      );

    case 'slug':
      return wrap(
        <>
          <input
            id={id}
            value={rawValue}
            onChange={(e) => onChange(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
            placeholder={field.placeholder ?? 'kitchen-renovation'}
            aria-invalid={Boolean(error || liveError)}
            aria-describedby={describedBy}
            className={`${inputClass} [direction:ltr] text-start`}
          />
          {!rawValue ? (
            <p className="mt-1.5 text-sm text-ink-muted">
              אם תשאיר ריק, המערכת תיצור מזהה כתובת קצר בעצמה.
            </p>
          ) : null}
        </>,
      );

    case 'color':
      return wrap(
        <div className="flex items-center gap-2">
          <input
            id={id}
            type="color"
            value={/^#[0-9a-fA-F]{6}$/.test(String(value ?? '')) ? String(value) : '#325b92'}
            onChange={(e) => onChange(e.target.value)}
            className="h-10 w-12 cursor-pointer rounded border border-line-strong bg-surface"
          />
          <input
            value={String(value ?? '')}
            placeholder="#325b92"
            onChange={(e) => onChange(e.target.value)}
            className={`${inputClass} [direction:ltr] text-start`}
          />
          {value ? (
            <button type="button" onClick={() => onChange('')} className="shrink-0 text-sm text-ink-muted hover:text-danger">
              איפוס
            </button>
          ) : null}
        </div>,
      );

    default:
      return wrap(
        <input
          id={id}
          type={field.kind === 'email' ? 'email' : field.kind === 'phone' ? 'tel' : field.kind === 'url' ? 'url' : 'text'}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          maxLength={'maxLength' in field ? field.maxLength : undefined}
          pattern={'pattern' in field ? field.pattern : undefined}
          title={'patternMessage' in field ? field.patternMessage : undefined}
          aria-invalid={Boolean(error || liveError)}
          aria-describedby={describedBy}
          className={inputClass}
        />,
      );
  }
}

function RepeatableList({ field, items, onChange, errors, path }: {
  field: Extract<Field, { kind: 'list' }>;
  items: Array<Record<string, unknown>>;
  onChange: (value: unknown) => void;
  errors: Record<string, string>;
  path: string;
}) {
  const [open, setOpen] = useState<number | null>(items.length === 0 ? null : 0);

  const update = (index: number, next: Record<string, unknown>) => {
    const copy = [...items];
    copy[index] = next;
    onChange(copy);
  };
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved!);
    onChange(copy);
    setOpen(target);
  };
  const remove = (index: number) => {
    onChange(items.filter((_, i) => i !== index));
    setOpen(null);
  };
  const add = () => {
    const blank = Object.fromEntries(field.of.map((f) => [f.name, defaultValueFor(f)]));
    onChange([...items, blank]);
    setOpen(items.length);
  };

  const labelFor = (item: Record<string, unknown>, index: number) => {
    const raw = field.itemLabelField ? item[field.itemLabelField] : undefined;
    const text = typeof raw === 'string' && raw.trim() ? raw.trim() : `פריט ${index + 1}`;
    return text.length > 60 ? `${text.slice(0, 60)}…` : text;
  };

  return (
    <div className="mt-2 space-y-2">
      {items.map((item, index) => (
        <div key={index} className="rounded-lg border border-line bg-surface-alt">
          <div className="flex items-center gap-1 px-2 py-1.5">
            <button
              type="button"
              onClick={() => setOpen(open === index ? null : index)}
              aria-expanded={open === index}
              className="flex flex-1 items-center gap-2 rounded px-2 py-1.5 text-start text-sm font-medium text-ink hover:bg-surface"
            >
              <Icon name="chevron" size={16} className={`transition-transform ${open === index ? '-rotate-90' : ''}`} />
              {labelFor(item, index)}
            </button>
            <button type="button" onClick={() => move(index, -1)} disabled={index === 0}
              className="rounded p-1.5 text-ink-muted hover:bg-surface disabled:opacity-30" aria-label="הזזה למעלה">
              <Icon name="chevron" size={15} className="rotate-90" />
            </button>
            <button type="button" onClick={() => move(index, 1)} disabled={index === items.length - 1}
              className="rounded p-1.5 text-ink-muted hover:bg-surface disabled:opacity-30" aria-label="הזזה למטה">
              <Icon name="chevron" size={15} className="-rotate-90" />
            </button>
            <button type="button" onClick={() => remove(index)}
              className="rounded p-1.5 text-ink-muted hover:bg-danger/10 hover:text-danger" aria-label="מחיקת הפריט">
              <Icon name="close" size={15} />
            </button>
          </div>

          {open === index ? (
            <div className="grid gap-4 border-t border-line bg-surface p-4 sm:grid-cols-2">
              {field.of.map((child) => (
                <FieldInput
                  key={child.name}
                  field={child}
                  value={item[child.name] ?? defaultValueFor(child)}
                  onChange={(next) => update(index, { ...item, [child.name]: next })}
                  errors={errors}
                  path={`${path}.${index}`}
                  siblings={item}
                />
              ))}
            </div>
          ) : null}
        </div>
      ))}

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-muted">
          אין עדיין פריטים.
        </p>
      ) : null}

      {!field.maxItems || items.length < field.maxItems ? (
        <button
          type="button"
          onClick={add}
          className="inline-flex items-center gap-1.5 rounded border border-line-strong px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-brand-400 hover:text-brand-700"
        >
          <Icon name="plus" size={16} />
          {field.addLabel ?? 'הוספת פריט'}
        </button>
      ) : (
        <p className="text-xs text-ink-muted">הגעת למספר הפריטים המרבי ({field.maxItems}).</p>
      )}
    </div>
  );
}


const ICON_LABELS: Record<string, string> = {
  arrow: 'חץ', chevron: 'חץ קטן', check: 'אישור', close: 'סגירה', plus: 'הוספה', minus: 'הפחתה',
  document: 'מסמך', image: 'תמונה', inbox: 'תיבה', mail: 'מייל', phone: 'טלפון', whatsapp: 'וואטסאפ',
  'map-pin': 'מיקום', calendar: 'לוח שנה', clock: 'שעון', chart: 'נתונים', search: 'חיפוש',
  settings: 'הגדרות', shield: 'אבטחה', spark: 'ניצוץ', sparkles: 'ניצוצות', star: 'כוכב',
  quote: 'ציטוט', pencil: 'עריכה', eye: 'צפייה', link: 'קישור', external: 'קישור חיצוני',
  share: 'שיתוף', download: 'הורדה', globe: 'עולם', home: 'בית', users: 'אנשים',
  building: 'בניין', palette: 'צבעים', question: 'שאלה', heart: 'לב', leaf: 'עלה',
  hammer: 'כלי עבודה', menu: 'תפריט',
};

function IconPicker({ value, onChange }: { value: string; onChange: (value: unknown) => void }) {
  const [query, setQuery] = useState('');
  const shown = ADMIN_ICON_NAMES.filter((name) => {
    const needle = query.trim().toLocaleLowerCase('he');
    return !needle || name.includes(needle) || (ICON_LABELS[name] ?? '').includes(needle);
  });
  return (
    <div className="rounded border border-line bg-surface-alt p-3">
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="חיפוש אייקון לפי משמעות"
        className="mb-3 w-full rounded border border-line-strong bg-surface px-3 py-2 text-sm"
      />
      <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5">
        {shown.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={value === name}
            onClick={() => onChange(name)}
            className={`flex flex-col items-center gap-1 rounded border px-2 py-2 text-xs ${value === name ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line bg-surface text-ink-soft hover:border-brand-400'}`}
          >
            <Icon name={name} size={22} />
            <span>{ICON_LABELS[name] ?? name}</span>
          </button>
        ))}
      </div>
      {value ? (
        <button type="button" onClick={() => onChange('')} className="mt-2 text-xs font-medium text-ink-muted hover:text-danger">
          ללא אייקון
        </button>
      ) : <p className="mt-2 text-xs text-ink-muted">לא נבחר אייקון; המקום יישאר ללא סמל.</p>}
    </div>
  );
}


function JsonEditor({ id, value, onChange, describedBy, inputClass }: {
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
  describedBy?: string;
  inputClass: string;
}) {
  const [text, setText] = useState(() =>
    value === null || value === undefined ? '' : JSON.stringify(value, null, 2),
  );
  const [jsonError, setJsonError] = useState('');

  return (
    <>
      <textarea
        id={id}
        rows={7}
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (!next.trim()) {
            setJsonError('');
            onChange(null);
            return;
          }
          try {
            const parsed = JSON.parse(next) as unknown;
            setJsonError('');
            onChange(parsed);
          } catch {
            setJsonError('ההגדרה אינה JSON תקין. היא לא תישמר עד לתיקון.');
          }
        }}
        aria-invalid={Boolean(jsonError)}
        aria-describedby={[describedBy, jsonError ? `${id}-json-error` : ''].filter(Boolean).join(' ') || undefined}
        className={`${inputClass} font-mono text-xs [direction:ltr] text-start`}
      />
      {jsonError ? <p id={`${id}-json-error`} role="alert" className="mt-1.5 text-xs font-medium text-danger">{jsonError}</p> : null}
    </>
  );
}
