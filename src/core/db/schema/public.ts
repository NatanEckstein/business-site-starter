import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * CONTENT DATABASE (`CONTENT_DB_URL`) — published content only.
 *
 * The website reads this through a **read-only** connection. It must never
 * contain a draft, a form submission, a session, a token, an audit record or
 * any secret: those live in the admin database. Publishing copies a row from
 * the admin working copy into here; un-publishing deletes it.
 *
 * The shape is deliberately generic. Adding a content type ("services",
 * "team-members", "case-studies") adds rows, never tables — which is what makes
 * a new content type a declaration instead of a migration.
 */

/** Every published item of every content type. */
export const entries = sqliteTable(
  'entries',
  {
    id: text('id').primaryKey(),
    /** Content-type name, e.g. 'page' | 'post' | 'service'. */
    type: text('type').notNull(),
    /** URL segment, unique per type. Singletons use their type name. */
    slug: text('slug').notNull(),
    title: text('title').notNull().default(''),
    /** JSON object validated against the content type's field definitions. */
    data: text('data').notNull().default('{}'),
    /** JSON: { title, description, ogImageId, noindex, canonical, structuredData }. */
    seo: text('seo').notNull().default('{}'),
    sortOrder: integer('sort_order').notNull().default(0),
    featured: integer('featured', { mode: 'boolean' }).notNull().default(false),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => ({
    typeSlug: uniqueIndex('pub_entries_type_slug_uniq').on(t.type, t.slug),
    typeIdx: index('pub_entries_type_idx').on(t.type),
    orderIdx: index('pub_entries_order_idx').on(t.type, t.sortOrder),
    publishedIdx: index('pub_entries_published_idx').on(t.type, t.publishedAt),
  }),
);

/** Typed links between entries (e.g. post → author, service → case studies). */
export const entryRelations = sqliteTable(
  'entry_relations',
  {
    fromId: text('from_id').notNull(),
    field: text('field').notNull(),
    toId: text('to_id').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => ({
    pk: uniqueIndex('pub_relations_pk').on(t.fromId, t.field, t.toId),
    toIdx: index('pub_relations_to_idx').on(t.toId),
  }),
);

/** Published site settings: business identity, branding, SEO defaults, … */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull().default('null'),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

/** Public metadata for media referenced by published content. */
export const media = sqliteTable('media', {
  id: text('id').primaryKey(),
  url: text('url').notNull(),
  alt: text('alt').notNull().default(''),
  caption: text('caption').notNull().default(''),
  width: integer('width'),
  height: integer('height'),
  mimeType: text('mime_type').notNull().default(''),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

/** Permanent URL changes, applied by the middleware. */
export const redirects = sqliteTable(
  'redirects',
  {
    id: text('id').primaryKey(),
    fromPath: text('from_path').notNull(),
    toPath: text('to_path').notNull(),
    statusCode: integer('status_code').notNull().default(308),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    note: text('note').notNull().default(''),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => ({ fromIdx: uniqueIndex('pub_redirects_from_uniq').on(t.fromPath) }),
);

export const publicSchema = { entries, entryRelations, settings, media, redirects };

export type PublicEntryRow = typeof entries.$inferSelect;
export type MediaRow = typeof media.$inferSelect;
export type RedirectRow = typeof redirects.$inferSelect;
