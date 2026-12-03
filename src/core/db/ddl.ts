/**
 * Schema creation.
 *
 * Frozen initial schema used by the pre-migration db:setup. New content types
 * do not change SQL; actual schema changes must be appended as numbered,
 * explicit upgrades in `upgrades.ts` (pinned in scripts/db/migrations.ts). Do
 * not change this baseline after deployment: checksums protect sites that
 * already applied it.
 *
 * These statements plus the upgrades are what `schema/public.ts` and
 * `schema/admin.ts` describe; tests/export-and-config.test.ts checks the table
 * names, and tests/bootstrap.test.ts the columns.
 */

export const PUBLIC_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS entries (
     id TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     slug TEXT NOT NULL,
     title TEXT NOT NULL DEFAULT '',
     data TEXT NOT NULL DEFAULT '{}',
     seo TEXT NOT NULL DEFAULT '{}',
     sort_order INTEGER NOT NULL DEFAULT 0,
     featured INTEGER NOT NULL DEFAULT 0,
     published_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS pub_entries_type_slug_uniq ON entries (type, slug)`,
  `CREATE INDEX IF NOT EXISTS pub_entries_type_idx ON entries (type)`,
  `CREATE INDEX IF NOT EXISTS pub_entries_order_idx ON entries (type, sort_order)`,
  `CREATE INDEX IF NOT EXISTS pub_entries_published_idx ON entries (type, published_at)`,

  `CREATE TABLE IF NOT EXISTS entry_relations (
     from_id TEXT NOT NULL,
     field TEXT NOT NULL,
     to_id TEXT NOT NULL,
     position INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS pub_relations_pk ON entry_relations (from_id, field, to_id)`,
  `CREATE INDEX IF NOT EXISTS pub_relations_to_idx ON entry_relations (to_id)`,

  `CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL DEFAULT 'null',
     updated_at INTEGER NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS media (
     id TEXT PRIMARY KEY,
     url TEXT NOT NULL,
     alt TEXT NOT NULL DEFAULT '',
     caption TEXT NOT NULL DEFAULT '',
     width INTEGER,
     height INTEGER,
     mime_type TEXT NOT NULL DEFAULT '',
     updated_at INTEGER NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS redirects (
     id TEXT PRIMARY KEY,
     from_path TEXT NOT NULL,
     to_path TEXT NOT NULL,
     status_code INTEGER NOT NULL DEFAULT 308,
     enabled INTEGER NOT NULL DEFAULT 1,
     note TEXT NOT NULL DEFAULT '',
     updated_at INTEGER NOT NULL
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS pub_redirects_from_uniq ON redirects (from_path)`,
];

export const ADMIN_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS entries (
     id TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     slug TEXT NOT NULL,
     title TEXT NOT NULL DEFAULT '',
     data TEXT NOT NULL DEFAULT '{}',
     seo TEXT NOT NULL DEFAULT '{}',
     status TEXT NOT NULL DEFAULT 'draft',
     sort_order INTEGER NOT NULL DEFAULT 0,
     featured INTEGER NOT NULL DEFAULT 0,
     version INTEGER NOT NULL DEFAULT 1,
     has_unpublished_changes INTEGER NOT NULL DEFAULT 1,
     created_by TEXT NOT NULL DEFAULT '',
     updated_by TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     published_at INTEGER,
     deleted_at INTEGER
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS adm_entries_type_slug_uniq ON entries (type, slug)`,
  `CREATE INDEX IF NOT EXISTS adm_entries_type_idx ON entries (type, status)`,
  `CREATE INDEX IF NOT EXISTS adm_entries_updated_idx ON entries (updated_at)`,

  `CREATE TABLE IF NOT EXISTS entry_relations (
     from_id TEXT NOT NULL,
     field TEXT NOT NULL,
     to_id TEXT NOT NULL,
     position INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS adm_relations_pk ON entry_relations (from_id, field, to_id)`,
  `CREATE INDEX IF NOT EXISTS adm_relations_to_idx ON entry_relations (to_id)`,

  `CREATE TABLE IF NOT EXISTS entry_versions (
     id TEXT PRIMARY KEY,
     entry_id TEXT NOT NULL,
     version INTEGER NOT NULL,
     snapshot TEXT NOT NULL,
     label TEXT NOT NULL DEFAULT '',
     edited_by TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS adm_versions_entry_idx ON entry_versions (entry_id, version)`,

  `CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL DEFAULT 'null',
     updated_by TEXT NOT NULL DEFAULT '',
     updated_at INTEGER NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS submissions (
     id TEXT PRIMARY KEY,
     form_key TEXT NOT NULL,
     data TEXT NOT NULL DEFAULT '{}',
     status TEXT NOT NULL DEFAULT 'new',
     display_name TEXT NOT NULL DEFAULT '',
     contact TEXT NOT NULL DEFAULT '',
     landing_page TEXT NOT NULL DEFAULT '',
     submitted_via TEXT NOT NULL DEFAULT '',
     consent_marketing INTEGER NOT NULL DEFAULT 0,
     ip_hash TEXT,
     dedupe_hash TEXT,
     spam_score INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     deleted_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS adm_submissions_status_idx ON submissions (status)`,
  `CREATE INDEX IF NOT EXISTS adm_submissions_created_idx ON submissions (created_at)`,
  `CREATE INDEX IF NOT EXISTS adm_submissions_dedupe_idx ON submissions (dedupe_hash)`,

  `CREATE TABLE IF NOT EXISTS submission_notes (
     id TEXT PRIMARY KEY,
     submission_id TEXT NOT NULL,
     note TEXT NOT NULL,
     author_email TEXT NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS adm_notes_submission_idx ON submission_notes (submission_id)`,

  `CREATE TABLE IF NOT EXISTS notifications (
     id TEXT PRIMARY KEY,
     subject_type TEXT NOT NULL,
     subject_id TEXT NOT NULL,
     channel TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'pending',
     attempts INTEGER NOT NULL DEFAULT 0,
     last_error TEXT NOT NULL DEFAULT '',
     next_attempt_at INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     sent_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS adm_notifications_status_idx ON notifications (status, next_attempt_at)`,

  `CREATE TABLE IF NOT EXISTS sessions (
     id TEXT PRIMARY KEY,
     admin_email TEXT NOT NULL,
     auth_method TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     reauth_at INTEGER NOT NULL,
     ip_hash TEXT,
     user_agent TEXT NOT NULL DEFAULT '',
     revoked_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS adm_sessions_email_idx ON sessions (admin_email)`,

  `CREATE TABLE IF NOT EXISTS auth_states (
     id TEXT PRIMARY KEY,
     nonce TEXT NOT NULL,
     code_verifier TEXT NOT NULL,
     redirect_to TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS audit_log (
     id TEXT PRIMARY KEY,
     actor_type TEXT NOT NULL,
     actor_id TEXT NOT NULL,
     action TEXT NOT NULL,
     entity_type TEXT NOT NULL DEFAULT '',
     entity_id TEXT NOT NULL DEFAULT '',
     success INTEGER NOT NULL DEFAULT 1,
     changes TEXT NOT NULL DEFAULT '{}',
     ip_hash TEXT,
     request_id TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS adm_audit_entity_idx ON audit_log (entity_type, entity_id)`,
  `CREATE INDEX IF NOT EXISTS adm_audit_created_idx ON audit_log (created_at)`,

  `CREATE TABLE IF NOT EXISTS security_events (
     id TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '',
     ip_hash TEXT,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS adm_security_events_created_idx ON security_events (created_at)`,

  // A new table rather than new columns on security_events, for the same
  // reason as the AI tables below: an existing deployment runs this as-is.
  `CREATE TABLE IF NOT EXISTS security_event_counts (
     key TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     source TEXT NOT NULL,
     window_start INTEGER NOT NULL,
     count INTEGER NOT NULL DEFAULT 0,
     source_claims INTEGER NOT NULL DEFAULT 0,
     sample_claims INTEGER NOT NULL DEFAULT 0,
     first_seen_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     last_detail TEXT NOT NULL DEFAULT ''
   )`,
  `CREATE INDEX IF NOT EXISTS adm_security_counts_window_idx ON security_event_counts (window_start)`,

  `CREATE TABLE IF NOT EXISTS rate_limits (
     key TEXT PRIMARY KEY,
     count INTEGER NOT NULL DEFAULT 0,
     window_start INTEGER NOT NULL,
     blocked_until INTEGER
   )`,

  `CREATE TABLE IF NOT EXISTS idempotency_keys (
     key TEXT PRIMARY KEY,
     method TEXT NOT NULL,
     path TEXT NOT NULL,
     request_hash TEXT NOT NULL,
     response_status INTEGER,
     response_body TEXT,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS media (
     id TEXT PRIMARY KEY,
     storage_key TEXT NOT NULL,
     url TEXT NOT NULL,
     original_name TEXT NOT NULL DEFAULT '',
     mime_type TEXT NOT NULL DEFAULT '',
     size INTEGER NOT NULL DEFAULT 0,
     width INTEGER,
     height INTEGER,
     alt TEXT NOT NULL DEFAULT '',
     caption TEXT NOT NULL DEFAULT '',
     folder TEXT NOT NULL DEFAULT '',
     visibility TEXT NOT NULL DEFAULT 'public',
     created_by TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     deleted_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS adm_media_created_idx ON media (created_at)`,

  `CREATE TABLE IF NOT EXISTS maintenance_runs (
     id TEXT PRIMARY KEY,
     source TEXT NOT NULL,
     status TEXT NOT NULL,
     requested_by TEXT NOT NULL DEFAULT '',
     started_at INTEGER NOT NULL,
     finished_at INTEGER,
     duration_ms INTEGER NOT NULL DEFAULT 0,
     steps TEXT NOT NULL DEFAULT '[]',
     error TEXT NOT NULL DEFAULT ''
   )`,
  `CREATE INDEX IF NOT EXISTS adm_maintenance_runs_started_idx ON maintenance_runs (started_at)`,
];
