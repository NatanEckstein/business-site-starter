import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * ADMIN DATABASE — the working copy plus everything private.
 *
 * Drafts, form submissions, sessions, audit records and media metadata live
 * here and are never readable through the public
 * connection. Physically separate from the content database, ideally under a
 * different credential, so a leaked content-database token cannot reach any of it.
 */

/** Working copy of every content entry, in every state. */
export const entries = sqliteTable(
  'entries',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    slug: text('slug').notNull(),
    title: text('title').notNull().default(''),
    data: text('data').notNull().default('{}'),
    seo: text('seo').notNull().default('{}'),
    status: text('status', { enum: ['draft', 'published', 'archived'] }).notNull().default('draft'),
    sortOrder: integer('sort_order').notNull().default(0),
    featured: integer('featured', { mode: 'boolean' }).notNull().default(false),
    /** Bumped on every save; guards against two editors overwriting each other. */
    version: integer('version').notNull().default(1),
    /** True when the working copy differs from what is live. */
    hasUnpublishedChanges: integer('has_unpublished_changes', { mode: 'boolean' }).notNull().default(true),
    createdBy: text('created_by').notNull().default(''),
    updatedBy: text('updated_by').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (t) => ({
    typeSlug: uniqueIndex('adm_entries_type_slug_uniq').on(t.type, t.slug),
    typeIdx: index('adm_entries_type_idx').on(t.type, t.status),
    updatedIdx: index('adm_entries_updated_idx').on(t.updatedAt),
  }),
);

export const entryRelations = sqliteTable(
  'entry_relations',
  {
    fromId: text('from_id').notNull(),
    field: text('field').notNull(),
    toId: text('to_id').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => ({
    pk: uniqueIndex('adm_relations_pk').on(t.fromId, t.field, t.toId),
    toIdx: index('adm_relations_to_idx').on(t.toId),
  }),
);

/** Snapshot per save. Powers history and one-click restore. */
export const entryVersions = sqliteTable(
  'entry_versions',
  {
    id: text('id').primaryKey(),
    entryId: text('entry_id').notNull(),
    version: integer('version').notNull(),
    snapshot: text('snapshot').notNull(),
    label: text('label').notNull().default(''),
    editedBy: text('edited_by').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => ({ entryIdx: index('adm_versions_entry_idx').on(t.entryId, t.version) }),
);

/** Working copy of site settings; published into the content database. */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull().default('null'),
  updatedBy: text('updated_by').notNull().default(''),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

/** Form submissions — leads, contact messages, anything a visitor sends. */
export const submissions = sqliteTable(
  'submissions',
  {
    id: text('id').primaryKey(),
    /** Which form definition produced this. */
    formKey: text('form_key').notNull(),
    /** JSON object of the submitted, validated values. */
    data: text('data').notNull().default('{}'),
    status: text('status', { enum: ['new', 'in_progress', 'done', 'irrelevant', 'spam'] })
      .notNull().default('new'),
    /** Denormalised for list views and search. */
    displayName: text('display_name').notNull().default(''),
    contact: text('contact').notNull().default(''),
    /** The page the form was sent from, as a cleaned site path, or ''. */
    landingPage: text('landing_page').notNull().default(''),
    /** 'script' — the form's script sent it; 'form' — the browser posted it without JavaScript. */
    submittedVia: text('submitted_via').notNull().default(''),
    consentMarketing: integer('consent_marketing', { mode: 'boolean' }).notNull().default(false),
    /** Truncated + hashed. Never the raw address. */
    ipHash: text('ip_hash'),
    dedupeHash: text('dedupe_hash'),
    spamScore: integer('spam_score').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (t) => ({
    statusIdx: index('adm_submissions_status_idx').on(t.status),
    createdIdx: index('adm_submissions_created_idx').on(t.createdAt),
    dedupeIdx: index('adm_submissions_dedupe_idx').on(t.dedupeHash),
  }),
);

export const submissionNotes = sqliteTable(
  'submission_notes',
  {
    id: text('id').primaryKey(),
    submissionId: text('submission_id').notNull(),
    note: text('note').notNull(),
    authorEmail: text('author_email').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => ({ subIdx: index('adm_notes_submission_idx').on(t.submissionId) }),
);

/** Durable outbox for outbound notifications, with retry tracking. */
export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    channel: text('channel', { enum: ['email'] }).notNull(),
    /** `skipped` means the channel is not configured — a choice, not a failure. */
    status: text('status', { enum: ['pending', 'sent', 'failed', 'skipped'] }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error').notNull().default(''),
    nextAttemptAt: integer('next_attempt_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }),
  },
  (t) => ({ statusIdx: index('adm_notifications_status_idx').on(t.status, t.nextAttemptAt) }),
);

/** Server-side sessions. The browser holds only an opaque secret. */
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    adminEmail: text('admin_email').notNull(),
    authMethod: text('auth_method', { enum: ['google', 'password'] }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    reauthAt: integer('reauth_at', { mode: 'timestamp_ms' }).notNull(),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent').notNull().default(''),
    revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
  },
  (t) => ({ emailIdx: index('adm_sessions_email_idx').on(t.adminEmail) }),
);

/** Short-lived Google sign-in state (state, nonce, PKCE verifier). */
export const authStates = sqliteTable('auth_states', {
  id: text('id').primaryKey(),
  nonce: text('nonce').notNull(),
  codeVerifier: text('code_verifier').notNull(),
  redirectTo: text('redirect_to').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});

/** Append-only record of every administrative action. */
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    actorType: text('actor_type', { enum: ['admin', 'system'] }).notNull(),
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull().default(''),
    entityId: text('entity_id').notNull().default(''),
    success: integer('success', { mode: 'boolean' }).notNull().default(true),
    /** JSON summary of what changed. Values are redacted for secret fields. */
    changes: text('changes').notNull().default('{}'),
    ipHash: text('ip_hash'),
    requestId: text('request_id').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => ({
    entityIdx: index('adm_audit_entity_idx').on(t.entityType, t.entityId),
    createdIdx: index('adm_audit_created_idx').on(t.createdAt),
  }),
);

/**
 * Individual security events, kept verbatim — but only a bounded sample of
 * them. The exact counts live in `securityEventCounts`; see
 * `@core/security/events` for why the two are separate.
 */
export const securityEvents = sqliteTable(
  'security_events',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    detail: text('detail').notNull().default(''),
    ipHash: text('ip_hash'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => ({ createdIdx: index('adm_security_events_created_idx').on(t.createdAt) }),
);

/**
 * How many security events of a type arrived in one ten-minute window: one
 * row for the type as a whole (`source = '*'`) and one per source network,
 * up to a fixed number of sources per window.
 */
export const securityEventCounts = sqliteTable(
  'security_event_counts',
  {
    /** `${type}|${source}|${windowStart}` */
    key: text('key').primaryKey(),
    type: text('type').notNull(),
    /** A hashed network, `-` when the address is unknown, `*` for the type's total. */
    source: text('source').notNull(),
    windowStart: integer('window_start', { mode: 'timestamp_ms' }).notNull(),
    count: integer('count').notNull().default(0),
    /** On the total row: events that asked for a source counter of their own. */
    sourceClaims: integer('source_claims').notNull().default(0),
    /** On the total row: events that asked to be kept verbatim. */
    sampleClaims: integer('sample_claims').notNull().default(0),
    firstSeenAt: integer('first_seen_at', { mode: 'timestamp_ms' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'timestamp_ms' }).notNull(),
    lastDetail: text('last_detail').notNull().default(''),
  },
  (t) => ({ windowIdx: index('adm_security_counts_window_idx').on(t.windowStart) }),
);

export const rateLimits = sqliteTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull().default(0),
  windowStart: integer('window_start', { mode: 'timestamp_ms' }).notNull(),
  blockedUntil: integer('blocked_until', { mode: 'timestamp_ms' }),
});

export const idempotencyKeys = sqliteTable('idempotency_keys', {
  key: text('key').primaryKey(),
  method: text('method').notNull(),
  path: text('path').notNull(),
  requestHash: text('request_hash').notNull(),
  responseStatus: integer('response_status'),
  responseBody: text('response_body'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});

/** All uploaded files. Public ones are mirrored into the content database. */
export const media = sqliteTable(
  'media',
  {
    id: text('id').primaryKey(),
    storageKey: text('storage_key').notNull(),
    url: text('url').notNull(),
    originalName: text('original_name').notNull().default(''),
    mimeType: text('mime_type').notNull().default(''),
    size: integer('size').notNull().default(0),
    width: integer('width'),
    height: integer('height'),
    alt: text('alt').notNull().default(''),
    /**
     * The owner chose "decorative" for this image: its empty alt text is on
     * purpose, not missing. The image's default only; a place on the site that
     * knows better decides for itself (`SiteImage`'s `decorative`). Upgrade
     * `0002_media_decorative`.
     */
    decorative: integer('decorative', { mode: 'boolean' }).notNull().default(false),
    caption: text('caption').notNull().default(''),
    folder: text('folder').notNull().default(''),
    visibility: text('visibility', { enum: ['public', 'private'] }).notNull().default('public'),
    createdBy: text('created_by').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (t) => ({ createdIdx: index('adm_media_created_idx').on(t.createdAt) }),
);

/**
 * One row per run of the scheduled maintenance, whatever
 * started it. A row in `running` is also the lock that keeps two runs from
 * overlapping; one older than the lease is a run that died.
 */
export const maintenanceRuns = sqliteTable(
  'maintenance_runs',
  {
    id: text('id').primaryKey(),
    source: text('source').notNull(),
    status: text('status', { enum: ['running', 'ok', 'failed'] }).notNull(),
    requestedBy: text('requested_by').notNull().default(''),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
    durationMs: integer('duration_ms').notNull().default(0),
    steps: text('steps').notNull().default('[]'),
    error: text('error').notNull().default(''),
  },
  (t) => ({ startedIdx: index('adm_maintenance_runs_started_idx').on(t.startedAt) }),
);

export const adminSchema = {
  entries, entryRelations, entryVersions, settings, submissions, submissionNotes,
  notifications, sessions, authStates, auditLog, securityEvents, securityEventCounts,
  rateLimits, idempotencyKeys, media, maintenanceRuns,
};

export type AdminEntryRow = typeof entries.$inferSelect;
export type SubmissionRow = typeof submissions.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type MediaRow = typeof media.$inferSelect;
export type MaintenanceRunRow = typeof maintenanceRuns.$inferSelect;
