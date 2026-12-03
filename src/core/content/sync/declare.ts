/**
 * CONTENT FROM CODE — the declaration.
 *
 * A site keeps the content it is built with in code (`src/site/content/`):
 * pages, single pages such as the home page, settings groups such as the
 * business details and the menus, with references between entries and to
 * image files. `npm run content` compares that declaration with the
 * databases and loads it through the content engine, as often as needed, for
 * the whole life of the site (`./plan`, `./apply`).
 *
 * The declaration is plain data plus two markers, so it can be compared,
 * hashed and reported on:
 *
 *   ref('service', 'plumbing')     another entry, by type and address
 *   mediaFile('hero.webp', {...})   a file next to the declaration, uploaded
 *                                   to the media library once and reused
 *
 * This module reads no database and no environment: the site layer imports it.
 */

export type DeclaredStatus = 'published' | 'draft';

/** One entry of a collection type (`page`, `service`, …), identified by its address. */
export interface EntryDeclaration {
  slug: string;
  title: string;
  /**
   * The entry's fields. What is not given takes the field's default, so the
   * declaration is the whole content of the entry, not a patch over it.
   */
  data?: Record<string, unknown>;
  seo?: Record<string, unknown>;
  featured?: boolean;
  /** Written only when given; otherwise new entries are appended and the owner's order is kept. */
  sortOrder?: number;
  /** `published` (the default) or `draft`: a draft is created and kept unpublished. */
  status?: DeclaredStatus;
  /** Former addresses in code: the entry found there is renamed rather than duplicated. */
  renamedFrom?: string | string[];
}

/** A singleton type (`home`, `contact`): one entry, no address of its own. */
export type SingletonDeclaration = Omit<EntryDeclaration, 'slug' | 'renamedFrom'>;

export interface SiteContent {
  /**
   * Settings groups, by key (`business`, `contact`, `navigation`, `seo`, …).
   * Only the fields given are managed; the rest of the group is left alone.
   */
  settings?: Record<string, Record<string, unknown>>;
  /**
   * Entries, by content type: an array for a collection, an object for a
   * singleton. A type listed here is managed by code — `replace` may remove
   * its entries that are not declared (an empty array declares "none"). A
   * type not listed is never touched.
   */
  entries?: Record<string, EntryDeclaration[] | SingletonDeclaration>;
}

export interface MediaFileOptions {
  /** What the image shows, for people who cannot see it. Required unless `decorative`. */
  alt?: string;
  decorative?: boolean;
  caption?: string;
  /** Media library folder. */
  folder?: string;
}

export interface MediaMarker {
  $media: { file: string } & MediaFileOptions;
}

export interface RefMarker {
  $ref: { type: string; slug: string };
}

/** A link to another entry. A singleton is referred to by its type alone. */
export function ref(type: string, slug?: string): RefMarker {
  return { $ref: { type, slug: slug ?? type } };
}

/**
 * An image or document stored next to the declaration (by default
 * `src/site/content/media/`), by its path relative to that folder.
 */
export function mediaFile(file: string, options: MediaFileOptions = {}): MediaMarker {
  return { $media: { file, ...options } };
}

export function isRefMarker(value: unknown): value is RefMarker {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && '$ref' in value
    && (value as RefMarker).$ref && typeof (value as RefMarker).$ref.type === 'string');
}

export function isMediaMarker(value: unknown): value is MediaMarker {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && '$media' in value
    && (value as MediaMarker).$media && typeof (value as MediaMarker).$media.file === 'string');
}

/** Identity, with types: `export const siteContent = defineContent({ … })`. */
export function defineContent(content: SiteContent): SiteContent {
  return content;
}

/**
 * Layers on top of each other, the later winning: settings field by field,
 * a singleton as a whole, a collection entry by its address.
 */
export function mergeContent(...layers: Array<SiteContent | null | undefined>): SiteContent {
  const settings: Record<string, Record<string, unknown>> = {};
  const entries: Record<string, EntryDeclaration[] | SingletonDeclaration> = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [group, values] of Object.entries(layer.settings ?? {})) {
      settings[group] = { ...(settings[group] ?? {}), ...values };
    }
    for (const [type, declared] of Object.entries(layer.entries ?? {})) {
      const current = entries[type];
      if (Array.isArray(declared) && Array.isArray(current)) {
        const merged = [...current];
        for (const item of declared) {
          const at = merged.findIndex((existing) => existing.slug === item.slug);
          if (at === -1) merged.push(item);
          else merged[at] = item;
        }
        entries[type] = merged;
      } else {
        entries[type] = Array.isArray(declared) ? [...declared] : declared;
      }
    }
  }
  return { settings, entries };
}
