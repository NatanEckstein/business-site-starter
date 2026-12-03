'use client';

import { useEffect, useMemo, useState } from 'react';
import { analyzeSeo, searchPreview, seoScore, SEO_GUIDANCE, type SeoFinding } from '@core/seo/analysis';
import type { EntrySeo } from '@core/content/types';
import { useAdmin } from './AdminProvider';
import { Icon } from './icons';
import { FieldHelp, LengthMeter } from './ui';
import { MediaPicker } from './MediaPicker';
import { DestinationPicker } from './DestinationPicker';

/**
 * SEO panel.
 *
 * The requirement this answers: it is not enough for the system to *support* a
 * meta description. The person editing must know what it is, what to write,
 * how long it should be, and whether what they typed has a problem — at the
 * moment they are typing it, in Hebrew, without reading documentation.
 */
export function SeoPanel({ seo, onChange, pageTitle, path, siteName, bodyText, otherTitles, fallbackImageId, defaultShareImageId }: {
  seo: EntrySeo;
  onChange: (seo: EntrySeo) => void;
  pageTitle: string;
  path: string;
  siteName: string;
  bodyText?: string;
  otherTitles?: string[];
  /** The image this content type falls back to (a cover photo, usually). */
  fallbackImageId?: string | null;
  /** The site-wide share image, used when nothing else is set. */
  defaultShareImageId?: string | null;
}) {
  const { request, siteUrl } = useAdmin();
  const [structuredText, setStructuredText] = useState(() =>
    seo.structuredData ? JSON.stringify(seo.structuredData, null, 2) : '',
  );
  const [structuredError, setStructuredError] = useState('');

  // The share card must show the picture that will really be sent, which is the
  // same chain the server follows: this page's image, then the type's image
  // field, then the site-wide default.
  const shareImageId = seo.ogImageId || fallbackImageId || defaultShareImageId || '';
  const shareImageSource = seo.ogImageId
    ? 'התמונה שנבחרה לדף הזה'
    : fallbackImageId
      ? 'התמונה הראשית של הפריט'
      : defaultShareImageId ? 'תמונת השיתוף הכללית של האתר' : '';
  const [resolvedImage, setResolvedImage] = useState({ id: '', url: '' });
  useEffect(() => {
    if (!shareImageId) return;
    let cancelled = false;
    void request<{ item: { url: string } }>(`/api/admin/v1/media/${shareImageId}`).then((result) => {
      if (!cancelled) setResolvedImage({ id: shareImageId, url: result.ok && result.data ? result.data.item.url : '' });
    });
    return () => { cancelled = true; };
  }, [request, shareImageId]);
  const shareImageUrl = resolvedImage.id === shareImageId ? resolvedImage.url : '';

  const findings = useMemo(
    () => analyzeSeo({
      title: seo.title, description: seo.description, imageId: seo.ogImageId,
      slug: path.split('/').pop(), pageTitle, bodyText, otherTitles, noindex: seo.noindex,
    }),
    [seo, pageTitle, path, bodyText, otherTitles],
  );
  const score = seoScore(findings);
  const preview = searchPreview({
    title: seo.title || pageTitle,
    description: seo.description,
    url: path,
    siteName,
  });
  const problems = findings.filter((f) => f.level !== 'ok');

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-lg border border-line bg-surface-alt px-4 py-3">
        <div className={`num flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${
          score >= 85 ? 'bg-success' : score >= 60 ? 'bg-warning' : 'bg-danger'
        }`}>
          {score}
        </div>
        <p className="text-sm leading-relaxed text-ink-soft">
          {score >= 85
            ? 'הדף מוכן מבחינת קידום. אפשר להמשיך.'
            : problems.length === 1
              ? 'יש דבר אחד שכדאי לתקן לפני הפרסום.'
              : `יש ${problems.length} דברים שכדאי לתקן לפני הפרסום.`}
        </p>
      </div>

      <div>
        <label htmlFor="seo-title" className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-ink">
          <span>{SEO_GUIDANCE.title.label}</span>
          <LengthMeter value={seo.title ?? ''} min={SEO_GUIDANCE.title.min} max={SEO_GUIDANCE.title.max} />
        </label>
        <input
          id="seo-title"
          value={seo.title ?? ''}
          onChange={(e) => onChange({ ...seo, title: e.target.value })}
          placeholder={pageTitle}
          className="w-full rounded border border-line-strong bg-surface px-3 py-2 text-[0.95rem]"
        />
        <FieldHelp>{SEO_GUIDANCE.title.help}</FieldHelp>
        <p className="mt-1 text-xs text-ink-muted">דוגמה: {SEO_GUIDANCE.title.example}</p>
      </div>

      <div>
        <label htmlFor="seo-description" className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-ink">
          <span>{SEO_GUIDANCE.description.label}</span>
          <LengthMeter value={seo.description ?? ''} min={SEO_GUIDANCE.description.min} max={SEO_GUIDANCE.description.max} />
        </label>
        <textarea
          id="seo-description"
          rows={3}
          value={seo.description ?? ''}
          onChange={(e) => onChange({ ...seo, description: e.target.value })}
          className="w-full rounded border border-line-strong bg-surface px-3 py-2 text-[0.95rem]"
        />
        <FieldHelp>{SEO_GUIDANCE.description.help}</FieldHelp>
        <p className="mt-1 text-xs text-ink-muted">דוגמה: {SEO_GUIDANCE.description.example}</p>
      </div>

      <div>
        <p className="mb-1.5 text-sm font-medium text-ink">{SEO_GUIDANCE.image.label}</p>
        <MediaPicker
          value={seo.ogImageId ?? null}
          sizeHint={SEO_GUIDANCE.image.help}
          onChange={(value) => onChange({ ...seo, ogImageId: (value as string) || null })}
        />
      </div>

      <section aria-labelledby="seo-preview" className="rounded-lg border border-line p-4">
        <h3 id="seo-preview" className="mb-3 text-sm font-semibold text-ink">כך הדף ייראה בגוגל</h3>
        <div className="rounded bg-surface-alt p-3">
          <p className="num truncate text-xs text-success" dir="ltr">{siteName} › {preview.url}</p>
          <p className="mt-0.5 text-lg leading-snug text-[#1a0dab]">{preview.title || 'ללא כותרת'}</p>
          <p className="mt-0.5 text-sm leading-relaxed text-ink-soft">
            {preview.description || 'ללא תיאור – גוגל יבחר קטע טקסט מהדף.'}
          </p>
        </div>
      </section>

      <section aria-labelledby="seo-share-preview" className="rounded-lg border border-line p-4">
        <h3 id="seo-share-preview" className="mb-1 text-sm font-semibold text-ink">כך הקישור ייראה בשיתוף</h3>
        <p className="mb-3 text-xs leading-relaxed text-ink-muted">
          התצוגה הזו מדמה שליחת הקישור בוואטסאפ, בפייסבוק ובלינקדאין.
          {shareImageSource ? ` התמונה שתוצג: ${shareImageSource}.` : ' אין עדיין תמונה, ולכן יישלח קישור טקסט בלבד – מומלץ לבחור תמונה.'}
        </p>
        <div className="max-w-md overflow-hidden rounded-lg border border-line bg-surface-alt">
          {shareImageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shareImageUrl} alt="" className="aspect-[1200/630] w-full bg-surface object-cover" />
          ) : (
            <div className="flex aspect-[1200/630] w-full items-center justify-center bg-surface text-xs text-ink-muted">
              ללא תמונת שיתוף
            </div>
          )}
          <div className="border-t border-line px-3 py-2">
            <p className="num truncate text-[11px] uppercase text-ink-muted" dir="ltr">{hostOf(siteUrl)}</p>
            <p className="mt-0.5 line-clamp-2 text-sm font-semibold text-ink">{preview.title || 'ללא כותרת'}</p>
            <p className="mt-0.5 line-clamp-2 text-xs text-ink-muted">
              {preview.description || 'ללא תיאור – הרשת תבחר טקסט מהדף או לא תציג דבר.'}
            </p>
          </div>
        </div>
      </section>

      {problems.length > 0 ? (
        <ul className="space-y-2">
          {problems.map((finding, index) => <FindingRow key={index} finding={finding} />)}
        </ul>
      ) : null}

      <details className="rounded-lg border border-line">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink">הגדרות מתקדמות</summary>
        <div className="space-y-4 border-t border-line p-4">
          <label className="flex items-start gap-2.5">
            <input
              type="checkbox"
              checked={Boolean(seo.noindex)}
              onChange={(e) => onChange({ ...seo, noindex: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-brand-600"
            />
            <span className="text-sm">
              <span className="font-medium text-ink">להסתיר את הדף מגוגל</span>
              <span className="block text-ink-muted">
                הדף יישאר זמין בכתובת שלו, אך לא יופיע בתוצאות חיפוש. שימושי לדפי תודה או דפי נחיתה זמניים.
              </span>
            </span>
          </label>

          <div>
            <label htmlFor="seo-canonical" className="mb-1.5 block text-sm font-medium text-ink">כתובת קנונית</label>
            <DestinationPicker
              id="seo-canonical"
              value={seo.canonical ?? ''}
              onChange={(value) => onChange({ ...seo, canonical: value })}
            />
            <FieldHelp>
              למלא רק כשהתוכן הזה מופיע גם בכתובת אחרת, ורוצים לומר לגוגל איזו מהן היא המקורית. ברוב המקרים משאירים ריק.
            </FieldHelp>
          </div>

          <div className="border-t border-line pt-4">
            <label htmlFor="seo-structured-data" className="mb-1.5 block text-sm font-medium text-ink">
              נתונים מובנים מותאמים (Structured Data)
            </label>
            <p className="mb-2 text-xs leading-relaxed text-ink-muted">
              הגדרה מתקדמת למומחי SEO בלבד. המערכת כבר יוצרת נתונים מובנים רגילים; קוד JSON כאן רק מוסיף מידע מיוחד. ערך שגוי עלול למנוע מגוגל להבין את ההרחבה.
            </p>
            <textarea id="seo-structured-data" rows={6} value={structuredText} dir="ltr"
              placeholder={'{\n  "@type": "Service"\n}'}
              onChange={(event) => {
                const value = event.target.value;
                setStructuredText(value);
                if (!value.trim()) {
                  setStructuredError('');
                  onChange({ ...seo, structuredData: null });
                  return;
                }
                try {
                  const parsed = JSON.parse(value) as unknown;
                  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
                  setStructuredError('');
                  onChange({ ...seo, structuredData: parsed as Record<string, unknown> });
                } catch {
                  setStructuredError('הקוד אינו JSON תקין. הוא לא יישמר עד לתיקון.');
                }
              }}
              aria-invalid={Boolean(structuredError)}
              aria-describedby={structuredError ? 'seo-structured-error' : undefined}
              className="w-full rounded border border-line-strong bg-surface px-3 py-2 font-mono text-xs text-start" />
            {structuredError ? <p id="seo-structured-error" className="mt-1 text-xs font-medium text-danger">{structuredError}</p> : null}
          </div>
        </div>
      </details>
    </div>
  );
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url.replace(/^https?:\/\//, '').replace(/\/$/, ''); }
}

function FindingRow({ finding }: { finding: SeoFinding }) {
  const tone = {
    error: { icon: 'close', className: 'border-danger/30 bg-danger/5 text-danger' },
    warning: { icon: 'shield', className: 'border-warning/30 bg-warning/5 text-warning' },
    tip: { icon: 'spark', className: 'border-line bg-surface-alt text-ink-muted' },
    ok: { icon: 'check', className: 'border-success/30 bg-success/5 text-success' },
  }[finding.level];

  return (
    <li className={`flex items-start gap-2.5 rounded border px-3 py-2.5 text-sm ${tone.className}`}>
      <Icon name={tone.icon} size={16} className="mt-0.5 shrink-0" />
      <span className="text-ink">
        <span className="font-medium">{finding.message}</span>
        {finding.action ? <span className="block text-ink-muted">{finding.action}</span> : null}
      </span>
    </li>
  );
}
