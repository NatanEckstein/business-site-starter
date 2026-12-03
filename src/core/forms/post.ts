import { parseBoolean } from '@core/content/schema';
import { FORM_POST_FIELDS, isPublicField } from './fields';
import type { FormDefinition, PostedSubmission } from './types';

/**
 * A FORM THE BROWSER POSTED ITSELF.
 *
 * Without JavaScript a browser sends the form as `name=value` pairs: a text box
 * as its text, a ticked checkbox as its value and an unticked one not at all,
 * a group of checkboxes as the same name once per ticked box. This turns that
 * into the same `{ values, meta, honeypot }` the JSON path delivers, reading
 * each field for the shape its kind holds — so `submitForm()` runs one
 * pipeline whichever way the visitor sent it.
 *
 * Only declared fields are read. A file where text belongs counts as absent,
 * and so does anything posted under a name the form does not have.
 */
export interface FormPostSource {
  get(name: string): unknown;
  getAll(name: string): unknown[];
}

export interface PostedForm extends PostedSubmission {
  /** The page the form was on, as the browser said it. Checked by the caller before use. */
  returnTo: string;
}

export function readFormPost(form: FormDefinition, source: FormPostSource): PostedForm {
  const first = (name: string): string | undefined => {
    const value = source.get(name);
    return typeof value === 'string' ? value : undefined;
  };
  const all = (name: string): string[] => source.getAll(name).filter((value): value is string => typeof value === 'string');
  const ticked = (name: string): boolean => all(name).some((value) => parseBoolean(value) === true);

  const values: Record<string, unknown> = {};
  for (const field of form.fields) {
    if (!isPublicField(field)) continue;
    if (field.kind === 'boolean') values[field.name] = ticked(field.name);
    else if (field.kind === 'multiselect') values[field.name] = all(field.name).filter((value) => value !== '');
    else {
      const value = first(field.name);
      if (value !== undefined) values[field.name] = value;
    }
  }

  const returnTo = first(FORM_POST_FIELDS.returnTo) ?? '';
  return {
    values,
    meta: {
      consentRequired: ticked(FORM_POST_FIELDS.consent),
      consentMarketing: ticked(FORM_POST_FIELDS.marketing),
      formToken: first(FORM_POST_FIELDS.token) || undefined,
      // No script ran to remember where the visit began; the page the form was
      // on is the closest honest answer.
      landingPage: returnTo.split(/[?#]/)[0] || undefined,
    },
    // Any value at all in the trap, however many times it was posted.
    honeypot: all(FORM_POST_FIELDS.honeypot).find((value) => value.trim() !== '') ?? '',
    returnTo,
  };
}

