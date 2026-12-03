'use client';

import type { Ref } from 'react';
import { ALT_MAX_LENGTH, type ImagePurpose } from '@core/media/alt';

/**
 * "Is this image meaningful or decorative?" and its description, asked the
 * same way wherever an image is uploaded or edited: the media library, its
 * details dialog and the picker inside a content field. The rule itself
 * lives in `@core/media/alt`.
 */
export function ImagePurposeFields({ id, purpose, onPurpose, alt, onAlt, error, altRef, documentsToo = false }: {
  /** Prefix for the ids inside; unique on the page. */
  id: string;
  purpose: ImagePurpose;
  onPurpose: (purpose: ImagePurpose) => void;
  alt: string;
  onAlt: (alt: string) => void;
  /** Why the description cannot be saved yet, in Hebrew. */
  error?: string;
  altRef?: Ref<HTMLInputElement>;
  /** Uploads that may also be a PDF, which needs neither choice nor description. */
  documentsToo?: boolean;
}) {
  const altId = `${id}-alt`;
  const helpId = `${id}-alt-help`;
  const errorId = `${id}-alt-error`;
  const options: Array<{ value: ImagePurpose; title: string; body: string }> = [
    {
      value: 'meaningful',
      title: 'תמונה בעלת משמעות',
      body: 'מוסיפה מידע שאין בטקסט שלידה: עבודה שעשיתם, מוצר, אדם, מקום, או טקסט שכתוב בתמונה. נדרש תיאור.',
    },
    {
      value: 'decorative',
      title: 'תמונה קישוטית',
      body: 'רק מעצבת את הדף (רקע, אווירה) או חוזרת על מה שכתוב לידה. נשארת בלי תיאור, וקורא מסך מדלג עליה.',
    },
  ];

  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="text-sm font-medium text-ink">מה התמונה עושה בדף?</legend>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
          {options.map((option) => (
            <label
              key={option.value}
              className={`flex cursor-pointer items-start gap-2 rounded border bg-surface p-3 text-sm ${
                purpose === option.value ? 'border-brand-600 ring-1 ring-brand-600' : 'border-line-strong'
              }`}
            >
              <input
                type="radio"
                name={`${id}-purpose`}
                value={option.value}
                checked={purpose === option.value}
                onChange={() => onPurpose(option.value)}
                className="mt-1 shrink-0"
              />
              <span>
                <span className="block font-semibold text-ink">{option.title}</span>
                <span className="mt-0.5 block text-ink-muted">{option.body}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {purpose === 'meaningful' ? (
        <div>
          <label htmlFor={altId} className="block text-sm font-medium text-ink">תיאור חלופי לתמונה (Alt text)</label>
          <input
            ref={altRef}
            id={altId}
            value={alt}
            maxLength={ALT_MAX_LENGTH}
            onChange={(event) => onAlt(event.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${errorId} ${helpId}` : helpId}
            className="mt-1 w-full rounded border border-line-strong bg-surface px-3 py-2 text-sm"
          />
          {error ? <p id={errorId} role="alert" className="mt-1.5 text-sm font-medium text-danger">{error}</p> : null}
          <p id={helpId} className="mt-1.5 text-sm leading-relaxed text-ink-muted">
            תיאור טוב אומר במשפט קצר מה רואים ולמה זה חשוב כאן, למשל ״מטבח אחרי שיפוץ, עם משטח עץ ואי במרכז״.
            בלי ״תמונה של״ ובלי שם הקובץ. אם יש בתמונה טקסט, כתבו אותו.
          </p>
        </div>
      ) : null}

      <p className="text-sm leading-relaxed text-ink-muted">
        אותה תמונה בכמה מקומות? אם היא מוסיפה מידע באחד מהם, בחרו ״בעלת משמעות״: מקום שבו האתר משתמש בה לקישוט בלבד,
        כמו תמונה קטנה ליד הכותרת שהיא ממחישה, מסתיר את התיאור בעצמו.
        {documentsToo ? ' לקובץ PDF אין צורך בבחירה או בתיאור.' : ''}
      </p>
    </div>
  );
}
