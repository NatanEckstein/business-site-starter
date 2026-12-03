/**
 * RETENTION THE ENGINE DECIDES.
 *
 * Enquiries follow the window the owner sets in Settings. What is
 * here is not the owner's to change, for one of two reasons: it is how misuse
 * of the admin is reconstructed afterwards (the audit log, the security
 * telemetry), so a setting that shortened it would be a way to erase it; or it
 * is plumbing no owner should have to think about (delivery receipts, expired
 * counters).
 *
 * Each window is applied by the scheduled job (`/api/cron`). Nothing is kept
 * forever by accident: every table that grows with use is either listed here,
 * governed by a Settings window, or expires on its own.
 */
export const RETENTION = {
  /** Two years: long enough to reconstruct what happened to an account well after it happened. */
  auditLogDays: 730,
  /** Kept as long as the audit log it complements. Storage is bounded per window; see `@core/security/events`. */
  securityEventDays: 730,
  /** E-mail notification receipts: which enquiry, which attempt. No personal data, but no reason to keep them either. */
  notificationDays: 90,
  /** A rate-limit counter whose window closed this long ago and that blocks nobody. The longest window is an hour. */
  rateLimitHours: 24,
  /** The record of each scheduled maintenance run: enough history to see a pattern of failures, no personal data. */
  maintenanceRunDays: 90,
} as const;

export const DAY_MS = 86_400_000;

/** The moment before which rows `days` old are due for deletion. */
export function cutoff(days: number, now = Date.now()): Date {
  return new Date(now - days * DAY_MS);
}
