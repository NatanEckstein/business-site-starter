'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { usePathname } from 'next/navigation';
import type { Field, NumberField, SelectField } from '@core/content/fields';
import {
  CHECKED_VALUE, FORM_POST_FIELDS, PHONE_INPUT_PATTERN, formResultAnchor, initialFormValues, isPublicField, maxLengthFor, normalizeNumberInput,
  type FormInputValue, type FormInputValues,
} from '@core/forms/fields';
import { CONSENT_ERROR_KEY, type FormDefinition, type FormResult } from '@core/forms/types';
import { Icon } from './Icon';

/**
 * The public form.
 *
 * Fields, labels, help text and validation come from the form definition, so a
 * change in `src/site/forms.ts` is reflected here with no edit. Every kind a
 * public form supports (`@core/forms/fields`) gets its own control: a checkbox
 * for yes/no, a group of checkboxes for several choices, buttons or a list for
 * one, a date picker, a number box with its unit. Errors are shown per field,
 * in Hebrew, and listed in a summary that links to each field — and the whole
 * form stays usable with the keyboard and a screen reader.
 *
 * It works before, and without, its script. The markup is a real form that
 * posts to `/api/forms/<key>`; the browser checks what it can (required,
 * e-mail, phone, length) and sends it itself, and the server answers with this
 * page again, showing the outcome (`prepareForm()` hands it in as `result`).
 * Once the script runs it takes over: it sends JSON and shows errors without a
 * reload. The page the form was sent from goes with the enquiry, so the inbox
 * can show where it was written.
 */

/** Numbers go to the server as numbers when they are numbers; anything else as typed, for the server to refuse. */
function payload(form: FormDefinition, values: FormInputValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of form.fields) {
    if (!isPublicField(field) || !(field.name in values)) continue;
    const value = values[field.name];
    if (field.kind === 'number' && typeof value === 'string') {
      const text = normalizeNumberInput(value) as string;
      const number = text === '' ? NaN : Number(text);
      out[field.name] = text === '' ? '' : Number.isFinite(number) ? number : value.trim();
    } else {
      out[field.name] = value;
    }
  }
  return out;
}

export interface SiteFormProps {
  form: FormDefinition;
  formToken: string;
  /**
   * The outcome of a submission this browser made without JavaScript, from
   * `prepareForm()`. The form opens on it: the thank-you panel, or the errors
   * with the visitor's answers still filled in.
   */
  result?: FormResult | null;
  className?: string;
}

type State = 'idle' | 'sending' | 'done' | 'error';

const CONSENT_MESSAGE = 'כדי שנוכל לחזור אליך, צריך לאשר את השורה הזו.';

export function SiteForm({ form, formToken, result = null, className = '' }: SiteFormProps) {
  const returned = result && result.status !== 'sent' ? result : null;
  const [values, setValues] = useState<FormInputValues>(() => initialFormValues(form, returned?.values));
  const [errors, setErrors] = useState<Record<string, string>>(returned?.errors ?? {});
  const [state, setState] = useState<State>(result?.status === 'sent' ? 'done' : returned ? 'error' : 'idle');
  const [message, setMessage] = useState(returned?.message ?? '');
  const [dropped, setDropped] = useState<string[]>(returned?.dropped ?? []);
  const [consent, setConsent] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const pathname = usePathname() ?? '';
  const formRef = useRef<HTMLFormElement>(null);
  const honeypot = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  /** Set by a submission made here, so focus moves only in answer to the visitor. */
  const focusNext = useRef<'summary' | 'success' | null>(null);

  // Until this runs, the browser validates and sends the form itself. From
  // here on the script does both, with the server's Hebrew messages.
  useEffect(() => {
    if (formRef.current) formRef.current.noValidate = true;
  }, []);

  useEffect(() => {
    const target = focusNext.current === 'summary' ? summaryRef.current : focusNext.current === 'success' ? successRef.current : null;
    focusNext.current = null;
    target?.focus();
  }, [state, errors]);

  function set(name: string, value: FormInputValue) {
    setValues((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => {
      if (!previous[name]) return previous;
      const next = { ...previous };
      delete next[name];
      return next;
    });
  }

  function fail(nextErrors: Record<string, string>, nextMessage: string) {
    setErrors(nextErrors);
    setMessage(nextMessage);
    setDropped([]);
    focusNext.current = 'summary';
    setState('error');
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === 'sending') return;
    if (form.consent && !consent) {
      fail({ [CONSENT_ERROR_KEY]: CONSENT_MESSAGE }, 'נדרש אישור כדי לשלוח את הפנייה.');
      return;
    }
    setState('sending');
    setErrors({});

    try {
      const response = await fetch(`/api/forms/${form.key}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          values: payload(form, values),
          meta: { landingPage: pathname, consentRequired: consent, consentMarketing: marketing, formToken },
          honeypot: honeypot.current?.value ?? '',
        }),
      });
      const body = (await response.json()) as { ok?: boolean; errors?: Record<string, string>; message?: string };

      if (!response.ok || !body.ok) {
        fail(body.errors ?? {}, body.message ?? 'משהו השתבש בשליחה. נסה שוב, או צור קשר בטלפון.');
        return;
      }

      focusNext.current = 'success';
      setState('done');
    } catch {
      fail({}, 'אין כרגע חיבור לשרת. נסה שוב בעוד רגע.');
    }
  }

  if (state === 'done') return <SuccessPanel form={form} className={className} panelRef={successRef} />;

  const fieldId = (name: string) => `${form.key}-${name}`;
  const fields = form.fields.filter(isPublicField);
  // The summary links each error to the control that holds it: the input, or
  // the first box of a group.
  const problems: Array<{ target: string; text: string }> = [
    ...fields.filter((field) => errors[field.name]).map((field) => ({
      target: field.kind === 'multiselect' || (field.kind === 'select' && field.inline) ? `${fieldId(field.name)}-0` : fieldId(field.name),
      text: errors[field.name]!,
    })),
    ...(errors[CONSENT_ERROR_KEY] ? [{ target: `${form.key}-consent`, text: errors[CONSENT_ERROR_KEY]! }] : []),
  ];
  const droppedLabels = dropped.map((name) => form.fields.find((field) => field.name === name)?.label ?? name);
  const showSummary = state === 'error' && Boolean(message || problems.length);

  /*
   * The markup works before, and without, the script: every value has a
   * `name`, required fields say so, and the browser posts the form itself to
   * `/api/forms/<key>`. The fields marked `data-form-platform` carry what the
   * server needs to send the visitor back to this page.
   */
  return (
    <>
      <form
        ref={formRef}
        action={`/api/forms/${form.key}`}
        method="post"
        onSubmit={onSubmit}
        data-site-form={form.key}
        className={`space-y-5 ${className}`}
      >
        <input type="hidden" name={FORM_POST_FIELDS.token} value={formToken} data-form-platform="" />
        <input type="hidden" name={FORM_POST_FIELDS.returnTo} value={pathname} data-form-platform="" />
        {/* Invisible to people, irresistible to bots. */}
        <div aria-hidden className="absolute start-[-9999px] h-px w-px overflow-hidden opacity-0">
          <label htmlFor={`${form.key}-website`}>אל תמלא שדה זה</label>
          <input ref={honeypot} id={`${form.key}-website`} name={FORM_POST_FIELDS.honeypot} type="text" tabIndex={-1} autoComplete="off" />
        </div>

        <div
          ref={summaryRef}
          id={formResultAnchor(form.key, false)}
          role="alert"
          tabIndex={-1}
          data-form-error
          hidden={!showSummary}
          className="rounded border border-danger/40 bg-danger/5 px-4 py-3 text-danger"
        >
          {showSummary ? (
            <>
              {message ? <p className="font-semibold">{message}</p> : null}
              {problems.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1 ps-5">
                  {problems.map((problem) => (
                    <li key={problem.target}>
                      <a href={`#${problem.target}`} className="underline underline-offset-4">{problem.text}</a>
                    </li>
                  ))}
                </ul>
              ) : null}
              {droppedLabels.length > 0 ? (
                <p className="mt-2">
                  הטקסט הארוך שכתבת בשדה {droppedLabels.join(', ')} לא נשמר בדרך חזרה לדף. צריך להקליד אותו שוב.
                </p>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          {fields.map((field) => (
            <FormField
              key={field.name}
              field={field}
              value={values[field.name]}
              error={errors[field.name]}
              onChange={(value) => set(field.name, value)}
              id={fieldId(field.name)}
            />
          ))}
        </div>

        {form.consent ? (
          <fieldset className="space-y-2.5 border-t border-line pt-4">
            <legend className="sr-only">אישורים</legend>
            <Checkbox
              id={`${form.key}-consent`}
              name={FORM_POST_FIELDS.consent}
              required
              checked={consent}
              onChange={(checked) => {
                setConsent(checked);
                if (checked) setErrors((previous) => {
                  if (!previous[CONSENT_ERROR_KEY]) return previous;
                  const next = { ...previous };
                  delete next[CONSENT_ERROR_KEY];
                  return next;
                });
              }}
              label={form.consent.requiredLabel}
              error={errors[CONSENT_ERROR_KEY]}
            />
            {form.consent.marketingLabel ? (
              <Checkbox
                id={`${form.key}-marketing`}
                name={FORM_POST_FIELDS.marketing}
                checked={marketing}
                onChange={setMarketing}
                label={form.consent.marketingLabel}
              />
            ) : null}
          </fieldset>
        ) : null}

        <button
          type="submit"
          disabled={state === 'sending'}
          data-sending-label="שולח…"
          className="inline-flex items-center justify-center gap-2 rounded bg-brand-600 px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {state === 'sending' ? 'שולח…' : form.submitLabel}
        </button>
      </form>
      <SuccessPanel form={form} className={className} hidden />
    </>
  );
}

function SuccessPanel({ form, className, hidden, panelRef }: {
  form: FormDefinition; className: string; hidden?: boolean; panelRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={panelRef}
      id={formResultAnchor(form.key, true)}
      tabIndex={-1}
      className={`rounded-lg border border-success/30 bg-success/5 p-6 ${className}`}
      role="status"
      aria-live="polite"
      hidden={hidden}
      data-form-success={form.key}
    >
      <p className="flex items-center gap-2 text-lg font-semibold text-success">
        <Icon name="check" /> {form.success.title}
      </p>
      <p className="mt-2 leading-relaxed text-ink-soft">{form.success.body}</p>
    </div>
  );
}

const AUTOCOMPLETE: Record<string, string> = {
  name: 'name', fullName: 'name', email: 'email', phone: 'tel', company: 'organization', city: 'address-level2',
};

const KIND_AUTOCOMPLETE: Partial<Record<Field['kind'], string>> = { email: 'email', phone: 'tel', url: 'url' };

/** "בין 1 ל-12", "לפחות 0", "עד 10": the range a number field accepts, said once beside it. */
function rangeHint(field: NumberField): string | null {
  const { min, max } = field;
  if (min !== undefined && max !== undefined) return `מספר בין ${min} ל-${max}`;
  if (min !== undefined) return `מספר, לפחות ${min}`;
  if (max !== undefined) return `מספר, עד ${max}`;
  return null;
}

function Label({ htmlFor, field, as = 'label' }: { htmlFor?: string; field: Field; as?: 'label' | 'legend' }) {
  const content: ReactNode = (
    <>
      {field.label}
      {field.required ? <span className="text-danger" aria-hidden> *</span> : null}
      {field.required ? <span className="sr-only"> (שדה חובה)</span> : null}
    </>
  );
  return as === 'legend'
    ? <legend className="mb-1.5 block text-sm font-medium text-ink">{content}</legend>
    : <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-ink">{content}</label>;
}

function FormField({ field, value, error, onChange, id }: {
  field: Field;
  value: FormInputValue | undefined;
  error?: string;
  onChange: (value: FormInputValue) => void;
  id: string;
}) {
  const range = field.kind === 'number' ? rangeHint(field) : null;
  const unit = field.kind === 'number' ? field.unit : undefined;
  const describedBy = [
    error ? `${id}-error` : null,
    field.help ? `${id}-help` : null,
    range ? `${id}-range` : null,
    unit ? `${id}-unit` : null,
  ].filter(Boolean).join(' ') || undefined;
  const group = field.kind === 'multiselect' || (field.kind === 'select' && field.inline);
  const wide = field.kind === 'textarea' || field.width === 'full'
    || (field.width === undefined && (group || field.kind === 'boolean'));
  const ltr = 'ltr' in field && field.ltr !== undefined ? field.ltr : ['email', 'phone', 'url'].includes(field.kind);

  // The border is what shows an empty field is a field: it is held to 3:1
  // against the page (WCAG 1.4.11), so it uses a text token, not a divider one.
  // A placeholder is text too, and keeps full secondary-text contrast.
  const inputClass = `w-full rounded border bg-surface px-3.5 py-2.5 text-base text-ink transition-colors placeholder:text-ink-muted ${
    error ? 'border-danger' : 'border-ink-muted focus:border-brand-500'
  } ${ltr ? 'text-start [direction:ltr]' : ''}`;

  const notes = (
    <>
      {range ? <p id={`${id}-range`} className="mt-1.5 text-sm text-ink-muted">{range}</p> : null}
      {field.help ? <p id={`${id}-help`} className="mt-1.5 text-sm text-ink-muted">{field.help}</p> : null}
      {error ? <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-danger">{error}</p> : null}
    </>
  );

  if (field.kind === 'boolean') {
    return (
      <div className={wide ? 'sm:col-span-2' : ''}>
        <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 text-base leading-relaxed text-ink">
          <input
            id={id}
            name={field.name}
            value={CHECKED_VALUE}
            type="checkbox"
            required={field.required}
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            className="mt-1 h-4 w-4 shrink-0 rounded border-ink-muted accent-brand-600"
          />
          <span>
            {field.label}
            {field.required ? <span className="text-danger" aria-hidden> *</span> : null}
            {field.required ? <span className="sr-only"> (שדה חובה)</span> : null}
          </span>
        </label>
        {notes}
      </div>
    );
  }

  if (group) {
    const options = (field as SelectField).options;
    const multiple = field.kind === 'multiselect';
    const chosen = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [];
    return (
      <fieldset className={wide ? 'sm:col-span-2' : ''} aria-describedby={describedBy}>
        <Label field={field} as="legend" />
        <div className={`flex flex-wrap gap-x-5 gap-y-2.5 rounded border px-3.5 py-3 ${error ? 'border-danger' : 'border-line'}`}>
          {options.map((option, index) => {
            const optionId = `${id}-${index}`;
            const checked = chosen.includes(option.value);
            return (
              <div key={option.value} className="min-w-0">
                <label htmlFor={optionId} className="flex cursor-pointer items-start gap-2 text-base text-ink">
                  <input
                    id={optionId}
                    name={field.name}
                    value={option.value}
                    type={multiple ? 'checkbox' : 'radio'}
                    // A required choice from buttons is enforced by the browser
                    // with no script; a required group of checkboxes cannot be,
                    // so the server says "choose at least one".
                    required={!multiple && field.required}
                    checked={checked}
                    onChange={(e) => {
                      if (!multiple) onChange(option.value);
                      else onChange(e.target.checked ? [...chosen, option.value] : chosen.filter((item) => item !== option.value));
                    }}
                    aria-invalid={Boolean(error) || undefined}
                    aria-describedby={option.help ? `${optionId}-help` : undefined}
                    className="mt-1 h-4 w-4 shrink-0 border-ink-muted accent-brand-600"
                  />
                  <span>{option.label}</span>
                </label>
                {option.help ? <p id={`${optionId}-help`} className="ms-6 text-sm text-ink-muted">{option.help}</p> : null}
              </div>
            );
          })}
        </div>
        {notes}
      </fieldset>
    );
  }

  const common = {
    id,
    name: field.name,
    required: field.required,
    value: typeof value === 'string' ? value : '',
    'aria-invalid': Boolean(error),
    'aria-describedby': describedBy,
    className: inputClass,
  };

  let control: ReactNode;
  if (field.kind === 'textarea') {
    control = (
      <textarea
        {...common}
        rows={field.rows ?? 4}
        maxLength={maxLengthFor(field)}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.placeholder}
      />
    );
  } else if (field.kind === 'select') {
    control = (
      <select {...common} onChange={(e) => onChange(e.target.value)}>
        <option value="">בחר…</option>
        {field.options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    );
  } else {
    // A web address is a text box with the address keyboard, not `type="url"`:
    // the browser would refuse "www.example.co.il" before the server could
    // complete it, and only for visitors without the script.
    const type = field.kind === 'email' ? 'email'
      : field.kind === 'phone' ? 'tel'
        : field.kind === 'date' ? (field.withTime ? 'datetime-local' : 'date')
          : 'text';
    const input = (
      <input
        {...common}
        type={type}
        inputMode={field.kind === 'phone' ? 'tel' : field.kind === 'number' ? (field.integer ? 'numeric' : 'decimal') : field.kind === 'url' ? 'url' : undefined}
        autoComplete={AUTOCOMPLETE[field.name] ?? KIND_AUTOCOMPLETE[field.kind] ?? 'on'}
        maxLength={maxLengthFor(field)}
        pattern={field.kind === 'phone' ? PHONE_INPUT_PATTERN : field.kind === 'text' ? field.pattern : undefined}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.placeholder}
      />
    );
    control = unit ? (
      <div className="flex items-center gap-2">
        {input}
        <span id={`${id}-unit`} className="shrink-0 text-base text-ink-soft">{unit}</span>
      </div>
    ) : input;
  }

  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <Label htmlFor={id} field={field} />
      {control}
      {notes}
    </div>
  );
}

function Checkbox({ id, name, required, checked, onChange, label, error }: {
  id: string; name: string; required?: boolean; checked: boolean; onChange: (value: boolean) => void; label: string; error?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 text-sm leading-relaxed text-ink-soft">
        <input
          id={id}
          name={name}
          value={CHECKED_VALUE}
          type="checkbox"
          required={required}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-ink-muted accent-brand-600"
        />
        <span>{label}</span>
      </label>
      {error ? <p id={`${id}-error`} className="mt-1 text-sm font-medium text-danger">{error}</p> : null}
    </div>
  );
}
