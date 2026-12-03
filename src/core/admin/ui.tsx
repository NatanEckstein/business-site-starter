import type { ReactNode } from 'react';

/**
 * Admin UI kit.
 *
 * The admin is a product the client uses every week, not a collection of CRUD
 * screens. These pieces keep it consistent: one card, one button, one empty
 * state, all Hebrew and RTL-native.
 */

export function Card({ children, className = '', as: Tag = 'div' }: {
  children: ReactNode; className?: string; as?: 'div' | 'section' | 'article';
}) {
  return <Tag className={`rounded-lg border border-line bg-surface p-5 ${className}`}>{children}</Tag>;
}

export function CardHeader({ title, description, action, id }: {
  title: string; description?: string; action?: ReactNode; id?: string;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id={id} className="text-lg font-semibold text-ink">{title}</h2>
        {description ? <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-muted">{description}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function PageHeader({ title, description, actions, breadcrumb }: {
  title: string; description?: string; actions?: ReactNode;
  breadcrumb?: Array<{ label: string; href?: string }>;
}) {
  return (
    <header className="mb-6">
      {breadcrumb?.length ? (
        <nav aria-label="מיקום" className="mb-2 text-sm text-ink-muted">
          <ol className="flex flex-wrap items-center gap-1.5">
            {breadcrumb.map((item, index) => (
              <li key={item.label} className="flex items-center gap-1.5">
                {index > 0 ? <span aria-hidden>›</span> : null}
                {item.href ? (
                  <a href={item.href} className="hover:text-ink">{item.label}</a>
                ) : (
                  <span className="text-ink">{item.label}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-ink">{title}</h1>
          {description ? <p className="mt-1.5 max-w-2xl leading-relaxed text-ink-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const BADGE_TONE: Record<BadgeTone, string> = {
  neutral: 'bg-surface-sunken text-ink-soft',
  success: 'bg-success/10 text-success',
  // Ink on the warning tint, as the environment banner: the warning colour on
  // its own tint measures about 4.46:1, under the 4.5:1 that text needs.
  warning: 'bg-warning/10 text-ink',
  danger: 'bg-danger/10 text-danger',
  info: 'bg-brand-50 text-brand-700',
};

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: BadgeTone }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-1 text-xs font-semibold ${BADGE_TONE[tone]}`}>
      {children}
    </span>
  );
}

export function EmptyState({ title, body, action, icon }: {
  title: string; body: string; action?: ReactNode; icon?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-line-strong bg-surface-alt px-6 py-14 text-center">
      {icon ? <div className="mb-3 flex justify-center text-ink-muted">{icon}</div> : null}
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="mx-auto mt-2 max-w-md leading-relaxed text-ink-muted">{body}</p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

/** Inline guidance. `tone` decides how loudly it speaks. */
export function Callout({ tone = 'info', title, children }: {
  tone?: 'info' | 'warning' | 'danger' | 'success'; title?: string; children: ReactNode;
}) {
  const styles = {
    info: 'border-brand-200 bg-brand-50 text-brand-900',
    warning: 'border-warning/30 bg-warning/5 text-ink',
    danger: 'border-danger/30 bg-danger/5 text-ink',
    success: 'border-success/30 bg-success/5 text-ink',
  }[tone];
  return (
    <div className={`rounded-lg border px-4 py-3 text-sm leading-relaxed ${styles}`}>
      {title ? <p className="mb-1 font-semibold">{title}</p> : null}
      {children}
    </div>
  );
}

export function StatTile({ label, value, hint, tone = 'neutral' }: {
  label: string; value: string | number; hint?: string; tone?: BadgeTone;
}) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className={`num mt-1 text-2xl font-bold ${tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-ink'}`}>
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-ink-muted">{hint}</p> : null}
    </div>
  );
}

export function StatusDot({ status }: { status: 'ok' | 'warn' | 'down' }) {
  const color = status === 'ok' ? 'bg-success' : status === 'warn' ? 'bg-warning' : 'bg-danger';
  const label = status === 'ok' ? 'תקין' : status === 'warn' ? 'דורש תשומת לב' : 'תקלה';
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function FieldHelp({ id, children }: { id?: string; children: ReactNode }) {
  return <p id={id} className="mt-1.5 text-sm leading-relaxed text-ink-muted">{children}</p>;
}

/** Count of characters against a recommended range, shown live while typing. */
export function LengthMeter({ value, min, max }: { value: string; min: number; max: number }) {
  const length = value.trim().length;
  const tone = length === 0 ? 'text-ink-muted' : length < min ? 'text-warning' : length > max ? 'text-danger' : 'text-success';
  return (
    <span className={`num text-xs font-medium ${tone}`}>
      {length}/{max}
    </span>
  );
}

/**
 * File chooser with Hebrew wording.
 *
 * A bare `<input type="file">` renders "Choose File / No file chosen" in the
 * browser's own language, which is the one piece of English a Hebrew admin
 * cannot otherwise get rid of. The input stays in the page — reachable by
 * keyboard and by screen readers — with a label styled as the button.
 */
export function FilePicker({ id, accept, disabled, label, hint, onFile }: {
  id: string;
  accept: string;
  disabled?: boolean;
  label: string;
  hint?: string;
  onFile: (file: File) => void;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <input
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFile(file);
          event.target.value = '';
        }}
        className="sr-only"
      />
      <label
        htmlFor={id}
        className={`cursor-pointer rounded bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-700 ${
          disabled ? 'pointer-events-none opacity-50' : ''
        }`}
      >
        {label}
      </label>
      {hint ? <span className="text-xs text-ink-muted">{hint}</span> : null}
    </span>
  );
}
