'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Field } from '@core/content/fields';
import { useAdmin, useUnsavedChanges } from './AdminProvider';
import { FieldInput } from './FieldInput';
import { Icon } from './icons';
import type { SettingsGroup, SiteSettings } from '@site/settings';
import { evaluateSetup } from '@core/content/setup';

/**
 * Each settings group keeps its own working copy and dirty state. Saving one
 * group never marks changes in another group as saved, and leaving the page —
 * or following any admin link — while a group is dirty asks first.
 */
export function SettingsForm({ groups, values, initialGroup, focusField, mode = 'settings', defaults }: {
  groups: SettingsGroup[];
  values: Record<string, Record<string, unknown>>;
  initialGroup?: string;
  focusField?: string;
  mode?: 'settings' | 'wizard';
  defaults?: SiteSettings;
}) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [active, setActive] = useState(initialGroup ?? groups[0]?.key ?? '');
  const [state, setState] = useState(values);
  const [savedState, setSavedState] = useState(values);
  const [errorsByGroup, setErrorsByGroup] = useState<Record<string, Record<string, string>>>({});
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [dirtyGroups, setDirtyGroups] = useState<Set<string>>(() => new Set());
  const [finishing, setFinishing] = useState(false);

  const hasUnsaved = dirtyGroups.size > 0;
  useUnsavedChanges(hasUnsaved);

  const group = groups.find((item) => item.key === active);
  const groupValues = group ? (state[group.key] ?? {}) : {};
  const errors = group ? (errorsByGroup[group.key] ?? {}) : {};
  const sections = useMemo(() => groupBySection(group?.fields ?? []), [group]);
  const progress = mode === 'wizard' && defaults ? evaluateSetup(savedState, groups, defaults) : null;
  const index = groups.findIndex((item) => item.key === active);

  useEffect(() => {
    if (!focusField || !group) return;
    const target = document.getElementById(`setting-${group.key}-${focusField}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (target?.querySelector('input, textarea, select, button') as HTMLElement | null)?.focus();
  }, [active, focusField, group]);

  if (!group) return null;

  function update(name: string, value: unknown) {
    setState((current) => ({ ...current, [group!.key]: { ...current[group!.key], [name]: value } }));
    setDirtyGroups((current) => new Set(current).add(group!.key));
    setErrorsByGroup((current) => ({
      ...current,
      [group!.key]: Object.fromEntries(Object.entries(current[group!.key] ?? {}).filter(([key]) => key !== name)),
    }));
  }

  function select(key: string) {
    setActive(key);
  }

  async function save() {
    const key = group!.key;
    if (!dirtyGroups.has(key)) {
      if (mode === 'wizard' && index < groups.length - 1) select(groups[index + 1]!.key);
      return;
    }
    setSavingGroup(key);
    setErrorsByGroup((current) => ({ ...current, [key]: {} }));
    const result = await request<{ values: Record<string, unknown> }>(`/api/admin/v1/settings/${key}`, {
      method: 'PUT',
      body: JSON.stringify({ values: state[key] ?? {} }),
    });
    setSavingGroup(null);
    if (!result.ok) {
      if (result.error?.details) {
        setErrorsByGroup((current) => ({ ...current, [key]: result.error!.details! }));
        toast('חלק מהשדות בקבוצה דורשים תיקון.', 'error');
      } else {
        toast(result.error?.message ?? 'השמירה נכשלה.', 'error');
      }
      return;
    }
    const saved = { ...state, [key]: result.data?.values ?? state[key] ?? {} };
    setSavedState(saved);
    setState(saved);
    setDirtyGroups((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
    toast(`הקבוצה "${group!.label}" נשמרה והאתר עודכן.`, 'success');
    if (mode === 'wizard' && index < groups.length - 1) select(groups[index + 1]!.key);
    router.refresh();
  }

  async function finish() {
    if (hasUnsaved) { toast('יש לשמור את השינויים לפני סיום ההגדרה.', 'error'); return; }
    if (!progress?.complete) { toast('עדיין חסרים פרטי חובה. בחר שלב שדורש השלמה.', 'error'); return; }
    setFinishing(true);
    const result = await request('/api/admin/v1/setup', { method: 'POST' });
    setFinishing(false);
    if (!result.ok) { toast(result.error?.message ?? 'לא ניתן לסיים את ההגדרה.', 'error'); return; }
    toast('ההגדרה הראשונית הושלמה.', 'success');
    router.push('/admin');
    router.refresh();
  }

  return (
    <div>
      {progress ? (
        <div className="mb-5 rounded-lg border border-line bg-surface p-4" aria-live="polite">
          <p className="font-semibold text-ink">התקדמות בהגדרת האתר: <span className="num">{progress.percent}%</span></p>
          <progress className="mt-2 w-full accent-brand-600" value={progress.done} max={progress.total || 1}>
            {progress.percent}%
          </progress>
          <p className="mt-1 text-xs text-ink-muted">ההתקדמות מבוססת על פרטי החובה שנשמרו. אפשר לחזור לכל שלב בהמשך.</p>
        </div>
      ) : null}
    <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
      <nav aria-label="קבוצות הגדרות">
        <ul className="space-y-0.5">
          {groups.map((item) => {
            const dirty = dirtyGroups.has(item.key);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => select(item.key)}
                  aria-current={active === item.key ? 'true' : undefined}
                  className={`flex w-full items-center gap-2.5 rounded px-3 py-2 text-start text-sm transition-colors ${
                    active === item.key ? 'bg-brand-50 font-semibold text-brand-800' : 'text-ink-soft hover:bg-surface-alt'
                  }`}
                >
                  <Icon name={item.icon} size={16} className="shrink-0 text-ink-muted" />
                  <span className="min-w-0 flex-1">{item.label}</span>
                  {mode === 'wizard' && progress?.steps.find((step) => step.key === item.key)?.complete
                    ? <span className="text-xs text-success">הושלם</span> : null}
                  {dirty ? <span className="h-2 w-2 shrink-0 rounded-full bg-warning" title="יש שינויים שלא נשמרו" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
        {hasUnsaved ? (
          <p className="mt-3 rounded border border-warning/30 bg-warning/5 px-3 py-2 text-xs leading-relaxed text-ink-soft">
            יש שינויים שלא נשמרו ב-{dirtyGroups.size} {dirtyGroups.size === 1 ? 'קבוצה' : 'קבוצות'}. כל קבוצה נשמרת בנפרד.
          </p>
        ) : null}
      </nav>

      <div>
        <div className="rounded-lg border border-line bg-surface p-5">
          <h2 className="text-lg font-semibold text-ink">{group.label}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-muted">{group.description}</p>
          {mode === 'wizard' ? (
            <p className="mt-2 text-xs font-semibold text-ink-soft">
              שלב {index + 1} מתוך {groups.length}. שדות שמסומנים כחובה נדרשים לסיום; שדות מומלצים משפרים את האתר ואפשר להשלים אותם בהמשך.
              {group.setupAnyOf?.length ? ' יש למלא לפחות דרך קשר אחת.' : ''}
            </p>
          ) : null}

          {sections.map((section) => (
            <section key={section.name ?? 'main'} className={section.name ? 'mt-6' : 'mt-5'}>
              {section.name ? (
                <h3 className="mb-3 border-b border-line pb-2 text-sm font-semibold text-ink">{section.name}</h3>
              ) : null}
              <div className="grid gap-5 sm:grid-cols-2">
                {section.fields.map((field) => (
                  <div key={field.name} id={`setting-${group.key}-${field.name}`} className={field.width === 'full' ? 'sm:col-span-2' : ''}>
                  {mode === 'wizard' && field.setup ? (
                    <p className="mb-1 text-xs font-semibold text-ink-soft">{field.setup === 'required' ? 'חובה לסיום' : 'מומלץ'}</p>
                  ) : null}
                  <FieldInput
                    field={field}
                    value={groupValues[field.name]}
                    onChange={(value) => update(field.name, value)}
                    errors={errors}
                    siblings={groupValues}
                  />
                  </div>
                ))}
              </div>
            </section>
          ))}

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-5">
            <button
              type="button"
              onClick={save}
              disabled={savingGroup !== null || (mode === 'settings' && !dirtyGroups.has(group.key))}
              className="rounded bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {savingGroup === group.key ? 'שומר…' : mode === 'wizard' ? (index === groups.length - 1 ? 'שמירת השלב' : 'שמירה ומעבר לשלב הבא') : `שמירת ${group.label}`}
            </button>
            {mode === 'wizard' && index > 0 ? (
              <button type="button" onClick={() => select(groups[index - 1]!.key)} className="rounded border border-line-strong px-4 py-2.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600">לשלב הקודם</button>
            ) : null}
            {mode === 'wizard' && index < groups.length - 1 ? (
              <button type="button" onClick={() => select(groups[index + 1]!.key)} className="rounded border border-line-strong px-4 py-2.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600">מעבר לשלב הבא בלי שמירה</button>
            ) : null}
            <p className="text-sm text-ink-muted">
              {dirtyGroups.has(group.key)
                ? 'השינויים בקבוצה הזו עדיין לא נשמרו.'
                : 'הקבוצה הזו שמורה. שינויים בקבוצות אחרות נשמרים בנפרד.'}
            </p>
          </div>
        </div>
        {mode === 'wizard' && index === groups.length - 1 ? (
          <button type="button" onClick={finish} disabled={finishing || !progress?.complete}
            className="mt-4 rounded bg-brand-600 px-5 py-2.5 font-semibold text-white disabled:opacity-50">
            {finishing ? 'מסיים…' : 'סיום ההגדרה הראשונית'}
          </button>
        ) : null}
      </div>
    </div>
    </div>
  );
}

function groupBySection(fields: Field[]) {
  const groups: Array<{ name?: string; fields: Field[] }> = [];
  for (const field of fields) {
    const existing = groups.find((item) => item.name === field.section);
    if (existing) existing.fields.push(field);
    else groups.push({ name: field.section, fields: [field] });
  }
  return groups;
}
