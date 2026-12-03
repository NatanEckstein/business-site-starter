import type { Field } from '@core/content/fields';

/**
 * Key the consent failure is reported under. Not a field name — consent is not
 * one of the form's fields — so both the server and the form refer to this
 * constant rather than repeating the string and drifting apart.
 */
export const CONSENT_ERROR_KEY = '__consent';

/**
 * FORM DEFINITION.
 *
 * A form is declared once in `src/site/forms.ts` and the platform provides the
 * rendered form, validation, anti-spam, storage, the admin inbox, notifications
 * and CSV export. Adding a field to a form is a one-line change that
 * immediately appears on the site and in the inbox.
 */
export interface FormDefinition {
  /** Machine key. Appears in the API path and in the inbox filter. */
  key: string;
  label: string;
  description?: string;
  fields: Field[];
  /** Field whose value names the submission in the inbox. */
  displayNameField?: string;
  /** Fields treated as a way to reach the sender (e-mail, phone). */
  contactFields?: string[];
  consent?: {
    /** Consent to be contacted back. Required by Israeli practice for leads. */
    requiredLabel: string;
    /** Optional marketing consent, stored separately. */
    marketingLabel?: string;
  };
  submitLabel: string;
  /** Shown in place of the form after a successful submission. */
  success: { title: string; body: string };
  notify?: {
    /** Send an e-mail to the business when configured. Default true. */
    email?: boolean;
  };
  antiSpam?: {
    /** Invisible field that only a bot fills in. Default true. */
    honeypot?: boolean;
    /** Reject submissions faster than this many seconds. Default 3. */
    minSeconds?: number;
    /** Reject bodies containing more than this many links. Default 3. */
    maxLinks?: number;
  };
}

export interface SubmissionMeta {
  /**
   * The visitor ticked the required-consent box. Checked on the server, so a
   * form declaring `consent.requiredLabel` cannot be submitted without it.
   */
  consentRequired?: boolean;
  /** The page the form was sent from. Cleaned by the server before it is stored. */
  landingPage?: string;
  consentMarketing?: boolean;
  /** HMAC-signed timestamp issued when the form was rendered. */
  formToken?: string;
}

/** A submission as the service receives it, whichever way it was posted. */
export interface PostedSubmission {
  values: Record<string, unknown>;
  meta: SubmissionMeta;
  honeypot: string;
}

/**
 * What became of a submission the browser posted without JavaScript, carried
 * back to the page it came from (`@core/forms/result`) so the form can show it:
 * the thank-you panel, or the errors beside the fields with what the visitor
 * typed still in them.
 */
export type FormResult =
  | { status: 'sent' }
  | {
    /** `invalid`: a field needs fixing. `failed`: nothing to fix, try again. */
    status: 'invalid' | 'failed';
    message: string;
    errors: Record<string, string>;
    values: Record<string, string | boolean | string[]>;
    /** Fields whose text was too long to carry back, and must be typed again. */
    dropped?: string[];
  };
