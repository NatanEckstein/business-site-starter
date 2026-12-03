'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAdmin } from './AdminProvider';

interface VersionSnapshot {
  title?: string;
  slug?: string;
  data?: Record<string, unknown>;
  seo?: unknown;
  featured?: boolean;
  sortOrder?: number;
}

export interface VersionRow {
  id: string;
  version: number;
  label: string;
  editedBy: string;
  createdAt: string;
  snapshot: VersionSnapshot;
}

/**
 * VERSION HISTORY.
 *
 * A snapshot records the content *as it was* before a save, so the interesting
 * question for any row is "what changed after this point" — for the newest row
 * that means comparing it with the content as it stands now. Showing the values
 * themselves, and not only the field names, is what lets someone decide whether
 * to restore without restoring first to find out.
 */

/**
 * Who saved, in words: an admin's e-mail as it is; the content loader and the
 * system by what they are (`@core/content/sync`), never by an internal id.
 */
const EDITOR_LABELS: Record<string, string> = {
  seed: 'תוכן מהקוד',
  'content-undo': 'ביטול טעינת תוכן מהקוד',
  system: 'המערכת',
};

function editorLabel(id: string): string {
  return EDITOR_LABELS[id] ?? id;
}

export function VersionHistory({ type, entryId, entryVersion, versions, current, fieldLabels }: {
  type: string;
  entryId: string;
  /** The entry's version as this screen shows it: a restore is refused if it has changed since. */
  entryVersion: number;
  versions: VersionRow[];
  /** The content as it is saved right now, i.e. what came after the newest version. */
  current: VersionSnapshot;
  fieldLabels: Record<string, string>;
}) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [busy, setBusy] = useState<number | null>(null);

  if (versions.length === 0) {
    return <p className="text-sm text-ink-muted">עדיין אין גרסאות קודמות. הן נוצרות בכל שמירה.</p>;
  }

  async function restore(version: number) {
    if (!window.confirm(`לשחזר את גרסה ${version}? המצב הנוכחי יישמר קודם כגרסה נוספת, ולכן אפשר יהיה לחזור גם ממנו.`)) return;
    setBusy(version);
    const result = await request(`/api/admin/v1/content/${type}/${entryId}/restore`, {
      method: 'POST', body: JSON.stringify({ version, expectedVersion: entryVersion }),
    });
    setBusy(null);
    if (result.ok) {
      toast('הגרסה שוחזרה כטיוטה. בדוק אותה ופרסם כשתהיה מוכן.', 'success');
      router.refresh();
    } else toast(result.error?.message ?? 'השחזור נכשל.', 'error');
  }

  return (
    <ul className="divide-y divide-line text-sm">
      {versions.map((version, index) => {
        // What the content became after this version: the next-newer snapshot,
        // or — for the newest row — the content as it is saved right now.
        const after = index === 0 ? current : versions[index - 1]!.snapshot;
        const diffs = diffAgainst(after, version.snapshot, fieldLabels);
        return (
          <li key={version.id} className="py-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="num font-medium text-ink">גרסה {version.version}{version.label ? ` · ${version.label}` : ''}</p>
                <p className="truncate text-xs text-ink-muted">
                  {new Date(version.createdAt).toLocaleString('he-IL')} · {editorLabel(version.editedBy)}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                  {diffs.length
                    ? `אחרי הגרסה הזו השתנו: ${diffs.map((diff) => diff.label).join(', ')}.`
                    : 'אין הבדל בתוכן בין הגרסה הזו למה שבא אחריה.'}
                </p>
              </div>
              <button type="button" disabled={busy === version.version} onClick={() => restore(version.version)}
                className="shrink-0 rounded px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50">
                {busy === version.version ? 'משחזר…' : 'שחזור'}
              </button>
            </div>
            <details className="mt-2 rounded border border-line bg-surface-alt">
              <summary className="cursor-pointer px-2.5 py-1.5 text-xs font-semibold text-ink">
                {index === 0 ? 'מה יחזור אם תשחזר את הגרסה הזו' : 'בדיקת הגרסה לפני שחזור'}
              </summary>
              <div className="space-y-2 border-t border-line px-2.5 py-2 text-xs">
                <dl className="space-y-1">
                  <PreviewRow label="כותרת" value={version.snapshot.title || 'ללא כותרת'} />
                  <PreviewRow label="כתובת הדף (Slug)" value={version.snapshot.slug || '–'} ltr />
                </dl>
                {diffs.length ? (
                  <div>
                    <p className="mb-1 font-semibold text-ink">מה השתנה מאז</p>
                    <ul className="space-y-1.5">
                      {diffs.map((diff) => (
                        <li key={diff.label} className="rounded border border-line bg-surface px-2 py-1.5">
                          <p className="font-medium text-ink">{diff.label}</p>
                          <p className="text-ink-muted">
                            <span className="text-ink">{diff.before}</span>
                            {' ← כיום: '}
                            <span>{diff.after}</span>
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : <p className="text-ink-muted">התוכן זהה למה שקיים כעת, כך שהשחזור לא ישנה דבר.</p>}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The values themselves, not only the field names: "what changed" is a question
 * about content, and nobody should have to restore a version to find out.
 */
function diffAgainst(
  after: VersionSnapshot,
  before: VersionSnapshot,
  labels: Record<string, string>,
): Array<{ label: string; before: string; after: string }> {
  const diffs: Array<{ label: string; before: string; after: string }> = [];
  if (after.title !== before.title) {
    diffs.push({ label: 'כותרת', before: short(before.title), after: short(after.title) });
  }
  if (after.slug !== before.slug) {
    diffs.push({ label: 'כתובת הדף', before: short(before.slug), after: short(after.slug) });
  }
  if (after.featured !== before.featured) {
    diffs.push({ label: 'הדגשה באתר', before: short(before.featured), after: short(after.featured) });
  }
  if (JSON.stringify(after.seo ?? {}) !== JSON.stringify(before.seo ?? {})) {
    diffs.push({ label: 'הופעה בגוגל ובשיתוף', before: 'הגדרות קודמות', after: 'הגדרות עדכניות' });
  }
  const keys = new Set([...Object.keys(after.data ?? {}), ...Object.keys(before.data ?? {})]);
  for (const key of keys) {
    const beforeValue = before.data?.[key];
    const afterValue = after.data?.[key];
    if (JSON.stringify(beforeValue) === JSON.stringify(afterValue)) continue;
    diffs.push({ label: labels[key] ?? key, before: short(beforeValue), after: short(afterValue) });
  }
  return diffs.slice(0, 12);
}

/** One readable line per value — never raw JSON in front of a business owner. */
function short(value: unknown): string {
  if (value === null || value === undefined || value === '') return '(ריק)';
  if (typeof value === 'boolean') return value ? 'פעיל' : 'כבוי';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value.length > 110 ? `${value.slice(0, 110)}…` : value;
  if (Array.isArray(value)) return value.length ? `${value.length} פריטים` : '(ריק)';
  return 'ערך מורכב';
}

function PreviewRow({ label, value, ltr = false }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[7rem_1fr]">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="break-words text-ink" dir={ltr ? 'ltr' : 'auto'}>{value}</dd>
    </div>
  );
}
