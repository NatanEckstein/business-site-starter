'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ContentTypeDefinition, Entry, EntrySeo } from '@core/content/types';
import { defaultValueFor } from '@core/content/fields';
import { useAdmin, useUnsavedChanges } from './AdminProvider';
import { FieldInput } from './FieldInput';
import { SeoPanel } from './SeoPanel';
import { Badge } from './ui';
import { Icon } from './icons';

/**
 * THE EDITOR.
 *
 * Generated entirely from the content type definition: sections, fields, help
 * text, validation and the SEO panel. No per-type editor code exists, which is
 * why adding a content type costs a declaration rather than a screen.
 *
 * Preview is deliberately *not* a fake live rendering. The editor tells the
 * person exactly what they are editing and opens a real preview of the real
 * page in a new tab — honest, and always accurate.
 */

export interface EntryEditorProps {
  definition: ContentTypeDefinition;
  entry: Entry;
  publicPath: string | null;
  siteName: string;
  otherTitles: string[];
  /** Site-wide share image, shown in the share preview when nothing else is set. */
  defaultShareImageId?: string | null;
  isNew?: boolean;
}

type Tab = 'content' | 'seo' | 'settings';

export function EntryEditor({ definition, entry, publicPath, siteName, otherTitles, defaultShareImageId, isNew }: EntryEditorProps) {
  const router = useRouter();
  const { request, toast, siteUrl } = useAdmin();

  const [title, setTitle] = useState(entry.title);
  const [slug, setSlug] = useState(entry.slug);
  const [data, setData] = useState<Record<string, unknown>>(() => withDefaults(definition, entry.data));
  const [seo, setSeo] = useState<EntrySeo>(entry.seo ?? {});
  const [featured, setFeatured] = useState(entry.featured);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<Tab>('content');
  const [saving, setSaving] = useState(false);
  // `dirty` also starts true for a new entry, so its first save is offered even
  // before a keystroke; `touched` is the honest "you would lose something"
  // signal that guards navigation.
  const [dirty, setDirty] = useState(Boolean(isNew));
  const [touched, setTouched] = useState(false);
  const [version, setVersion] = useState(entry.version);
  const [status, setStatus] = useState(entry.status);
  const [id, setId] = useState(entry.id);

  useUnsavedChanges(touched);

  // After a refused save, focus goes to the first field marked invalid once
  // its tab has rendered, so a keyboard or screen-reader user lands on it.
  const focusFirstError = useRef(false);
  useEffect(() => {
    if (!focusFirstError.current) return;
    focusFirstError.current = false;
    document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors, tab]);

  /**
   * Adopt the server's view of what is saved, whenever it changes.
   *
   * `status` and `version` describe the stored entry, not what the person is
   * typing, and both can change underneath this component: giving a new entry
   * its own URL remounts the editor, and `router.refresh()` re-renders it. A
   * remount seeded from a render that started before the publish landed would
   * otherwise leave the screen saying "draft — not visible to anyone" about a
   * page that is live, with no way back except reloading.
   *
   * The fields follow too, unless the person has typed something not yet
   * saved: after a version is restored from the history panel the screen must
   * show the restored text. Keeping the old text while taking the new version
   * would let the next save overwrite the restore without any conflict.
   */
  const serverState = useRef({ status: entry.status, version: entry.version });
  const touchedRef = useRef(touched);
  useEffect(() => { touchedRef.current = touched; }, [touched]);
  useEffect(() => {
    if (serverState.current.status === entry.status && serverState.current.version === entry.version) return;
    serverState.current = { status: entry.status, version: entry.version };
    setStatus(entry.status);
    setVersion(entry.version);
    if (touchedRef.current) return;
    setTitle(entry.title);
    setSlug(entry.slug);
    setData(withDefaults(definition, entry.data));
    setSeo(entry.seo ?? {});
    setFeatured(entry.featured);
  }, [entry, definition]);

  const sections = useMemo(() => groupBySection(definition), [definition]);
  const routePattern = definition.route?.pattern ?? '/[slug]';
  const slugPath = routePattern.replace('[slug]', slug.trim());
  const fullUrl = `${siteUrl.replace(/\/$/, '')}${routePattern.replace('[slug]', slug.trim() || '…')}`;
  const slugWarning = slug.trim() && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())
    ? 'הכתובת יכולה להכיל אותיות אנגליות קטנות, ספרות ומקפים בלבד. אפשר גם להשאיר ריק והמערכת תיצור כתובת בעצמה.'
    : '';
  const bodyText = useMemo(() => textOf(data), [data]);
  const seoEnabled = definition.seo?.enabled !== false && Boolean(definition.route);

  function update(name: string, value: unknown) {
    setData((current) => ({ ...current, [name]: value }));
    setDirty(true);
    setTouched(true);
    setErrors((current) => {
      if (!Object.keys(current).some((key) => key === name || key.startsWith(`${name}.`))) return current;
      return Object.fromEntries(Object.entries(current).filter(([key]) => key !== name && !key.startsWith(`${name}.`)));
    });
  }

  async function save(publishAfter = false): Promise<Entry | null> {
    setSaving(true);
    setErrors({});
    const payload = { title, slug, data, seo, featured, version };

    // Publishing an entry that has nothing unsaved is one request, not two: a
    // save of identical content would only bump the version and add a history
    // entry that records no change.
    const skipSave = Boolean(id) && publishAfter && !dirty;
    const result = skipSave
      ? { ok: true as const, data: { entry: entry } }
      : id
        ? await request<{ entry: Entry }>(`/api/admin/v1/content/${definition.name}/${id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await request<{ entry: Entry }>(`/api/admin/v1/content/${definition.name}`, {
            method: 'POST',
            body: JSON.stringify(payload),
          });

    if (!result.ok || !result.data) {
      const details = result.error?.details;
      if (details) {
        const next = normalizeErrors(details);
        setErrors(next);
        toast('חלק מהשדות דורשים תיקון. הם מסומנים באדום.', 'error');
        // Show the tab that holds the first field to fix. The title is on the
        // content tab; only the address lives under "כתובת ומצב".
        const keys = Object.keys(next);
        const withError: Tab = keys.some((key) => key !== 'slug' && !key.startsWith('seo')) ? 'content'
          : next.slug ? 'settings'
            : seoEnabled && keys.some((key) => key.startsWith('seo')) ? 'seo' : 'content';
        setTab(withError);
        focusFirstError.current = true;
      } else {
        toast(result.error?.message ?? 'השמירה נכשלה.', 'error');
      }
      setSaving(false);
      return null;
    }

    const saved = skipSave ? { ...result.data.entry, id: id!, version } : result.data.entry;
    let finalEntry = saved;

    // "Publish" on a new entry is two requests, and the first one gives the
    // entry a URL. Navigating to that URL *between* them replaces this editor
    // with a fresh one, seeded from a server render that happened while the
    // entry was still a draft — so the publish result lands on a component the
    // person is no longer looking at, and the screen goes on saying "draft,
    // not visible to anyone" about a page that is live. The whole operation
    // therefore finishes first; the address bar catches up afterwards.
    if (publishAfter) {
      const published = await request<{ entry: Entry }>(`/api/admin/v1/content/${definition.name}/${saved.id}/publish`, {
        method: 'POST',
        body: '{}',
      });
      if (published.ok && published.data) {
        finalEntry = published.data.entry;
        toast('פורסם. השינוי כבר באתר.', 'success');
      } else {
        toast(published.error?.message ?? 'הפרסום נכשל.', 'error');
      }
    } else {
      toast('נשמר כטיוטה. עדיין לא באתר.', 'success');
    }

    setVersion(finalEntry.version);
    setStatus(finalEntry.status);
    setDirty(false);
    setTouched(false);
    setSaving(false);

    if (!id) {
      setId(finalEntry.id);
      router.replace(`/admin/content/${definition.name}/${finalEntry.id}`);
    }
    router.refresh();
    return finalEntry;
  }

  async function preview() {
    const target = window.open('about:blank', '_blank');
    const saved = dirty || !id ? await save(false) : null;
    const previewId = saved?.id || id;
    if (!previewId) {
      target?.close();
      return;
    }
    const href = `/api/preview?id=${encodeURIComponent(previewId)}`;
    if (target) target.location.replace(href);
    else router.push(href);
  }

  async function unpublish() {
    if (!id) return;
    const result = await request<{ entry: Entry }>(`/api/admin/v1/content/${definition.name}/${id}/unpublish`, {
      method: 'POST',
      body: '{}',
    });
    if (result.ok && result.data) {
      setStatus(result.data.entry.status);
      toast('הוסר מהאתר. התוכן נשמר כטיוטה.', 'success');
      router.refresh();
    } else {
      toast(result.error?.message ?? 'הפעולה נכשלה.', 'error');
    }
  }

  return (
    <div className="pb-24">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <TabButton active={tab === 'content'} onClick={() => setTab('content')}>תוכן</TabButton>
        {seoEnabled ? (
          <TabButton active={tab === 'seo'} onClick={() => setTab('seo')}>הופעה בגוגל</TabButton>
        ) : null}
        <TabButton active={tab === 'settings'} onClick={() => setTab('settings')}>כתובת ומצב</TabButton>
      </div>

      {tab === 'content' ? (
        <div className="space-y-6">
          <div className="rounded-lg border border-line bg-surface p-5">
            <label htmlFor="entry-title" className="mb-1.5 block text-sm font-medium text-ink">
              {definition.kind === 'singleton' ? 'שם הדף (פנימי)' : 'כותרת'}
              <span className="text-danger" aria-hidden> *</span>
            </label>
            <input
              id="entry-title"
              value={title}
              onChange={(e) => { setTitle(e.target.value); setDirty(true); setTouched(true); }}
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? 'entry-title-error' : undefined}
              className={`w-full rounded border bg-surface px-3 py-2.5 text-lg font-semibold ${errors.title ? 'border-danger' : 'border-line-strong'}`}
            />
            {errors.title ? <p id="entry-title-error" role="alert" className="mt-1.5 text-sm font-medium text-danger">{errors.title}</p> : null}
          </div>

          {sections.map((section) => (
            <section key={section.name ?? 'main'} className="rounded-lg border border-line bg-surface p-5">
              {section.name ? (
                <h2 className="mb-4 border-b border-line pb-2.5 text-base font-semibold text-ink">{section.name}</h2>
              ) : null}
              <div className="grid gap-5 sm:grid-cols-2">
                {section.fields.map((field) => (
                  <FieldInput
                    key={field.name}
                    field={field}
                    value={data[field.name]}
                    onChange={(value) => update(field.name, value)}
                    errors={errors}
                    siblings={data}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : null}

      {tab === 'seo' && seoEnabled ? (
        <div className="rounded-lg border border-line bg-surface p-5">
          <SeoPanel
            seo={seo}
            onChange={(next) => { setSeo(next); setDirty(true); setTouched(true); }}
            pageTitle={title}
            path={slugPath}
            siteName={siteName}
            bodyText={bodyText}
            otherTitles={otherTitles}
            fallbackImageId={definition.seo?.imageFrom ? (data[definition.seo.imageFrom] as string | null) : null}
            defaultShareImageId={defaultShareImageId}
          />
        </div>
      ) : null}

      {tab === 'settings' ? (
        <div className="space-y-5 rounded-lg border border-line bg-surface p-5">
          {definition.kind === 'collection' ? (
            <div>
              <label htmlFor="entry-slug" className="mb-1.5 block text-sm font-medium text-ink">כתובת הדף (Slug)</label>
              <div className="flex items-center gap-1 rounded border border-line-strong bg-surface px-3 py-2" dir="ltr">
                <span className="num shrink-0 text-sm text-ink-muted">
                  {routePattern.replace('[slug]', '')}
                </span>
                <input
                  id="entry-slug"
                  value={slug}
                  onChange={(e) => { setSlug(tidySlug(e.target.value)); setDirty(true); setTouched(true); }}
                  placeholder="kitchen-renovation"
                  aria-invalid={Boolean(errors.slug || slugWarning)}
                  aria-describedby={errors.slug || slugWarning ? 'entry-slug-error entry-slug-help' : 'entry-slug-help'}
                  className="w-full bg-transparent text-start text-sm outline-none"
                />
              </div>
              {errors.slug ? <p id="entry-slug-error" role="alert" className="mt-1.5 text-sm font-medium text-danger">{errors.slug}</p> : null}
              {!errors.slug && slugWarning ? (
                <p id="entry-slug-error" role="alert" className="mt-1.5 text-sm font-medium text-danger">{slugWarning}</p>
              ) : null}
              <p className="num mt-1.5 break-all text-sm text-ink-soft" dir="ltr">{fullUrl}</p>
              <div id="entry-slug-help" className="mt-1.5 space-y-1 text-sm leading-relaxed text-ink-muted">
                <p>כתובת הדף היא החלק האחרון בכתובת שלו: אותיות אנגליות קטנות, ספרות ומקפים.</p>
                {!slug.trim() ? (
                  <p>
                    השדה ריק, ולכן בשמירה המערכת תיצור כתובת אוטומטית וקצרה (למשל <span className="num" dir="ltr">item-3f9c2a1b</span>).
                    כתובת שמתארת את הדף באנגלית עדיפה – גם לגוגל וגם למי שמקבל את הקישור.
                  </p>
                ) : null}
                {status === 'published' && slug.trim() !== entry.slug ? (
                  <p className="font-medium text-warning">
                    הדף כבר מפורסם בכתובת <span className="num" dir="ltr">{entry.slug}</span>. בשמירה תיווצר אוטומטית
                    הפניה קבועה (Redirect) מהכתובת הישנה לחדשה, כך שקישורים שכבר פורסמו ימשיכו לעבוד.
                  </p>
                ) : (
                  <p>אחרי הפרסום עדיף לא לשנות את הכתובת; אם משנים, המערכת יוצרת הפניה מהכתובת הישנה.</p>
                )}
              </div>
            </div>
          ) : null}

          {definition.admin?.featurable ? (
            <label className="flex items-start gap-2.5">
              <input
                type="checkbox"
                checked={featured}
                onChange={(e) => { setFeatured(e.target.checked); setDirty(true); setTouched(true); }}
                className="mt-0.5 h-4 w-4 accent-brand-600"
              />
              <span className="text-sm">
                <span className="font-medium text-ink">להדגיש</span>
                <span className="block text-ink-muted">פריטים מודגשים מופיעים גם בדף הבית.</span>
              </span>
            </label>
          ) : null}

          <div className="rounded border border-line bg-surface-alt p-4">
            <p className="text-sm font-medium text-ink">מצב נוכחי</p>
            <p className="mt-1 text-sm text-ink-muted">
              {status === 'published'
                ? 'הפריט מפורסם ומוצג באתר.'
                : 'הפריט שמור כטיוטה. הוא לא מוצג לאף מבקר עד שתלחץ על ״פרסום״.'}
            </p>
            {status === 'published' ? (
              <button
                type="button"
                onClick={unpublish}
                className="mt-3 rounded border border-line-strong px-3 py-1.5 text-sm font-medium text-ink-soft hover:border-danger hover:text-danger"
              >
                הסרה מהאתר
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <SaveBar
        dirty={dirty}
        saving={saving}
        status={status}
        hasUnpublished={dirty || entry.hasUnpublishedChanges}
        publicPath={status === 'published' && !dirty ? publicPath : null}
        canPreview={Boolean(definition.route)}
        onPreview={preview}
        onSave={() => { void save(false); }}
        onPublish={() => { void save(true); }}
      />
    </div>
  );
}

function SaveBar({ dirty, saving, status, hasUnpublished, publicPath, canPreview, onPreview, onSave, onPublish }: {
  dirty: boolean; saving: boolean; status: string; hasUnpublished: boolean;
  publicPath: string | null; canPreview: boolean;
  onPreview: () => void; onSave: () => void; onPublish: () => void;
}) {
  return (
    <div className="fixed bottom-0 end-0 start-0 z-30 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 text-sm">
          {status === 'published'
            ? <Badge tone="success">מפורסם</Badge>
            : <Badge tone="neutral">טיוטה</Badge>}
          {hasUnpublished && status === 'published' ? <Badge tone="warning">יש שינויים שלא פורסמו</Badge> : null}
        </span>

        {publicPath ? (
          <a
            href={publicPath}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:text-brand-800"
          >
            <Icon name="external" size={16} />
            הדף המפורסם באתר
          </a>
        ) : null}
        {canPreview ? (
          <button
            type="button"
            onClick={onPreview}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded border border-line-strong px-3 py-1.5 text-sm font-medium text-brand-700 hover:border-brand-400 disabled:opacity-50"
          >
            <Icon name="eye" size={16} />
            {dirty ? 'שמירה ותצוגה מקדימה' : 'תצוגה מקדימה של הטיוטה'}
          </button>
        ) : null}

        <div className="ms-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onSave}
            disabled={saving || !dirty}
            className="rounded border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-brand-400 disabled:opacity-50"
          >
            {saving ? 'שומר…' : 'שמירת טיוטה'}
          </button>
          <button
            type="button"
            onClick={onPublish}
            disabled={saving}
            className="rounded bg-brand-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-700 disabled:opacity-50"
          >
            {status === 'published' ? 'פרסום השינויים' : 'פרסום לאתר'}
          </button>
        </div>
      </div>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      className={`rounded px-4 py-2 text-sm font-medium transition-colors ${
        active ? 'bg-brand-600 text-white' : 'bg-surface text-ink-soft hover:bg-surface-sunken'
      }`}
    >
      {children}
    </button>
  );
}

function groupBySection(definition: ContentTypeDefinition) {
  const groups: Array<{ name?: string; fields: ContentTypeDefinition['fields'] }> = [];
  for (const field of definition.fields) {
    const name = field.section;
    const existing = groups.find((g) => g.name === name);
    if (existing) existing.fields.push(field);
    else groups.push({ name, fields: [field] });
  }
  return groups;
}

function withDefaults(definition: ContentTypeDefinition, data: Record<string, unknown>) {
  const out = { ...data };
  for (const field of definition.fields) {
    if (out[field.name] === undefined) out[field.name] = defaultValueFor(field);
  }
  return out;
}

/** Zod paths arrive as `data.body`; the form addresses fields as `body`. */
function normalizeErrors(details: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(details).map(([key, message]) => [key.startsWith('data.') ? key.slice(5) : key, message]),
  );
}

/** Gentle live tidying: lower-case, spaces become hyphens. Nothing is deleted. */
function tidySlug(value: string): string {
  return value.toLowerCase().replace(/\s+/g, '-');
}

function textOf(data: Record<string, unknown>): string {
  return Object.values(data)
    .map((value) => (typeof value === 'string' ? value : ''))
    .join(' ')
    .replace(/[#*_>[\]()`]/g, ' ');
}
