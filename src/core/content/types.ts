import type { Field } from './fields';

/**
 * CONTENT TYPE DEFINITION.
 *
 * Declaring one of these in `src/site/content-types/` gives you, with no other
 * code: an admin section, list + search + ordering, a validated editor form,
 * draft/publish, version history, an API resource, SEO handling, sitemap
 * entries and export coverage.
 *
 * Definitions are plain data — see the note in `fields.ts`.
 */

export type EntryStatus = 'draft' | 'published' | 'archived';

export interface RouteConfig {
  /**
   * URL pattern. Use `[slug]` for a collection ('/services/[slug]') or a fixed
   * path for a singleton ('/about'). Omit `route` entirely for types that never
   * get their own page (FAQ entries, testimonials, navigation items…).
   */
  pattern: string;
  /** Include published entries in sitemap.xml. Default true. */
  sitemap?: boolean;
  changeFrequency?: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  /** 0.0–1.0. Relative importance inside this site only. */
  priority?: number;
}

export interface SeoConfig {
  /** Show the SEO panel in the editor. Default true when `route` is set. */
  enabled?: boolean;
  /** Field name whose value seeds the SEO title when it is left empty. */
  titleFrom?: string;
  descriptionFrom?: string;
  /** Media field used as the share image when none is chosen. */
  imageFrom?: string;
  /** schema.org @type emitted as JSON-LD, e.g. 'Service', 'Article', 'FAQPage'. */
  structuredDataType?: string;
}

export interface AdminConfig {
  /** Columns in the list view. Defaults to the title plus status. */
  listFields?: string[];
  /** Enable drag-to-reorder (writes `sortOrder`). */
  sortable?: boolean;
  searchFields?: string[];
  defaultSort?: { field: 'sortOrder' | 'updatedAt' | 'publishedAt' | 'title'; dir: 'asc' | 'desc' };
  /** Allow marking entries as featured. */
  featurable?: boolean;
  /** Hebrew label for the create button, e.g. "שירות חדש". */
  createLabel?: string;
  /** Shown when the list is empty — explain what this type is for. */
  emptyState?: { title: string; body: string };
  /** Keep out of the sidebar (still reachable through a parent screen). */
  hidden?: boolean;
  /** Sidebar grouping. */
  group?: 'content' | 'structure' | 'marketing';
}

export interface ContentTypeDefinition {
  /** Machine name: lowercase, kebab-case, stable. Used in URLs and the API. */
  name: string;
  label: { singular: string; plural: string };
  /** One Hebrew sentence explaining what this type holds. Shown in the admin. */
  description?: string;
  /** Icon key from `src/core/admin/icons.tsx`. */
  icon?: string;
  kind: 'collection' | 'singleton';
  /** Field holding the human-readable title. Default 'title'. */
  titleField?: string;
  route?: RouteConfig;
  fields: Field[];
  seo?: SeoConfig;
  admin?: AdminConfig;
  /** Guard rail for types that should stay small (e.g. 8 homepage highlights). */
  maxEntries?: number;
}

/** A content entry as the rest of the platform sees it. */
export interface Entry {
  id: string;
  type: string;
  slug: string;
  title: string;
  data: Record<string, unknown>;
  seo: EntrySeo;
  status: EntryStatus;
  sortOrder: number;
  featured: boolean;
  version: number;
  hasUnpublishedChanges: boolean;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface EntrySeo {
  title?: string;
  description?: string;
  ogImageId?: string | null;
  noindex?: boolean;
  canonical?: string;
  /** Extra JSON-LD merged into the generated structured data. */
  structuredData?: Record<string, unknown> | null;
}

/** A published entry, as read by the website. */
export interface PublishedEntry {
  id: string;
  type: string;
  slug: string;
  title: string;
  data: Record<string, unknown>;
  seo: EntrySeo;
  sortOrder: number;
  featured: boolean;
  publishedAt: string;
  updatedAt: string;
}
