'use client';

import { useRef, useState } from 'react';
import { DestinationPicker } from './DestinationPicker';

interface Tool {
  label: string;
  title: string;
  before: string;
  after?: string;
  line?: boolean;
}

const TOOLS: Tool[] = [
  { label: 'כותרת', title: 'כותרת משנה', before: '## ', line: true },
  { label: 'מודגש', title: 'טקסט מודגש', before: '**', after: '**' },
  { label: 'רשימה', title: 'רשימה עם תבליטים', before: '- ', line: true },
  { label: 'מספור', title: 'רשימה ממוספרת', before: '1. ', line: true },
  { label: 'ציטוט', title: 'ציטוט', before: '> ', line: true },
];

export function RichTextEditor({
  id,
  value,
  onChange,
  rows,
  placeholder,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  rows: number;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState('');
  const [linkHref, setLinkHref] = useState('');
  const selection = useRef<{ start: number; end: number }>({ start: 0, end: 0 });

  function rememberSelection() {
    const element = ref.current;
    if (element) selection.current = { start: element.selectionStart, end: element.selectionEnd };
  }

  function openLink() {
    rememberSelection();
    const { start, end } = selection.current;
    setLinkText(value.slice(start, end));
    setLinkHref('');
    setLinkOpen(true);
  }

  function insertLink() {
    const { start, end } = selection.current;
    const text = linkText.trim() || 'קישור';
    const markdown = `[${text}](${linkHref.trim()})`;
    onChange(`${value.slice(0, start)}${markdown}${value.slice(end)}`);
    setLinkOpen(false);
    requestAnimationFrame(() => {
      const element = ref.current;
      if (!element) return;
      element.focus();
      const caret = start + markdown.length;
      element.setSelectionRange(caret, caret);
    });
  }

  function apply(tool: Tool) {
    const element = ref.current;
    if (!element) return;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    let selected = value.slice(start, end);
    let prefix = tool.before;
    if (tool.line && start > 0 && value[start - 1] !== '\n') prefix = `\n${prefix}`;
    if (!selected) selected = tool.title;
    const next = `${value.slice(0, start)}${prefix}${selected}${tool.after ?? ''}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      element.focus();
      const caret = start + prefix.length + selected.length + (tool.after?.length ?? 0);
      element.setSelectionRange(caret, caret);
    });
  }

  return (
    <div className="overflow-hidden rounded border border-line-strong bg-surface">
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface-alt p-2" aria-label="כלי עריכת טקסט">
        {TOOLS.map((tool) => (
          <button
            key={tool.label}
            type="button"
            title={tool.title}
            onClick={() => apply(tool)}
            className="rounded border border-transparent px-2.5 py-1.5 text-xs font-semibold text-ink-soft hover:border-line-strong hover:bg-surface"
          >
            {tool.label}
          </button>
        ))}
        <button
          type="button"
          onClick={openLink}
          aria-expanded={linkOpen}
          title="קישור לדף באתר או לכתובת חיצונית"
          className="rounded border border-transparent px-2.5 py-1.5 text-xs font-semibold text-ink-soft hover:border-line-strong hover:bg-surface"
        >
          קישור
        </button>
        <button
          type="button"
          aria-pressed={preview}
          onClick={() => setPreview((current) => !current)}
          className="ms-auto rounded border border-line-strong px-2.5 py-1.5 text-xs font-semibold text-brand-700"
        >
          {preview ? 'חזרה לעריכה' : 'תצוגה מקדימה'}
        </button>
      </div>
      {linkOpen ? (
        <div className="space-y-3 border-b border-line bg-surface-alt p-3">
          <label className="block text-sm font-medium text-ink">
            הטקסט שעליו לוחצים
            <input
              value={linkText}
              onChange={(event) => setLinkText(event.target.value)}
              placeholder="למשל: לכל השירותים"
              className="mt-1 w-full rounded border border-line-strong bg-surface px-3 py-2 text-sm font-normal"
            />
          </label>
          <div>
            <p className="mb-1 text-sm font-medium text-ink">לאן הקישור מוביל</p>
            <DestinationPicker value={linkHref} onChange={setLinkHref} label="לאן הקישור מוביל" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={insertLink}
              disabled={!linkHref.trim()}
              className="rounded bg-brand-600 px-3.5 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              הוספת הקישור
            </button>
            <button type="button" onClick={() => setLinkOpen(false)} className="rounded border border-line-strong px-3 py-1.5 text-sm font-medium">
              ביטול
            </button>
            {!linkHref.trim() ? <span className="text-xs text-ink-muted">בחר דף באתר או הזן כתובת כדי להוסיף את הקישור.</span> : null}
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="min-h-48 space-y-3 p-4 text-sm leading-relaxed text-ink" aria-label="תצוגה מקדימה של הטקסט">
          <Preview value={value} />
        </div>
      ) : (
        <textarea
          ref={ref}
          id={id}
          rows={rows}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onSelect={rememberSelection}
          onKeyUp={rememberSelection}
          onMouseUp={rememberSelection}
          placeholder={placeholder}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className="block w-full resize-y bg-surface px-3 py-3 text-[0.95rem] leading-relaxed text-ink outline-none placeholder:text-ink-muted/70"
        />
      )}
      <p className="border-t border-line px-3 py-2 text-xs text-ink-muted">
        הכפתורים מוסיפים כותרות, הדגשות, קישורים ורשימות; קישור לדף באתר נבחר לפי שם, בלי להקליד כתובת.
        אפשר לעבור לתצוגה מקדימה בכל רגע – אין צורך להכיר Markdown.
      </p>
    </div>
  );
}

function Preview({ value }: { value: string }) {
  if (!value.trim()) return <p className="text-ink-muted">התצוגה תופיע כאן אחרי שתכתוב תוכן.</p>;
  return (
    <>
      {value.split(/\n{2,}/).map((block, index) => {
        const text = block.replace(/^#{1,6}\s+/, '').replace(/^[-*>]\s+/gm, '• ');

        if (/^##?\s/.test(block)) return <h3 key={index} className="text-xl font-bold">{inline(text)}</h3>;
        if (/^(?:[-*]\s.+\n?)+$/.test(block)) {
          return <ul key={index} className="list-disc space-y-1 ps-5">{block.split('\n').map((line, i) => <li key={i}>{inline(line.replace(/^[-*]\s+/, ''))}</li>)}</ul>;
        }
        if (/^(?:\d+[.)]\s.+\n?)+$/.test(block)) {
          return <ol key={index} className="num list-decimal space-y-1 ps-5">{block.split('\n').map((line, i) => <li key={i}>{inline(line.replace(/^\d+[.)]\s+/, ''))}</li>)}</ol>;
        }
        if (/^>\s/.test(block)) return <blockquote key={index} className="border-s-4 border-brand-300 ps-3 text-ink-soft">{inline(text)}</blockquote>;
        return <p key={index} className="whitespace-pre-wrap">{inline(text)}</p>;
      })}
    </>
  );
}

function inline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return parts.map((part, index) => {
    const bold = part.match(/^\*\*(.+)\*\*$/);
    if (bold) return <strong key={index}>{bold[1]}</strong>;
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) return <span key={index} className="text-brand-700 underline">{link[1]}</span>;
    return part;
  });
}
