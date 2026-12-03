import 'server-only';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import { MAX_UPLOAD_BYTES, sniffMime } from '@core/media/upload-guard';
import { storageMode } from '@core/media/storage';
import { env } from '@core/env';
import { settingsGroups, siteSettingsDefaults } from '@site/settings';
import { defaultDataFor, type Field } from '../fields';
import { entrySchema, fieldErrors, objectSchema, sanitizeData } from '../schema';
import { entryPath, getContentType, isReservedPath } from '../registry';
import type { ContentTypeDefinition } from '../types';
import {
  isMediaMarker, isRefMarker, type DeclaredStatus, type EntryDeclaration, type MediaFileOptions, type SiteContent,
  type SingletonDeclaration,
} from './declare';
import {
  addressesOf, canonical, deletionOf, entryOwnership, isCodeActor, isUntouchedScaffold, loadVersions,
  type Deletion, type Ownership, type VersionRow,
} from './ownership';
import { readLock } from './runs';

/**
 * THE PLAN: what the declaration in code would change in the databases, item
 * by item — read only, nothing is written here.
 *
 * Every declared entry is found in the database by its address (or a former
 * one), compared field by field after the same validation and sanitising a
 * save applies, and given its owner (`./ownership`). Entries of a type the
 * declaration manages that it does not declare are "extra": `replace` may
 * remove them. The plan is the same whatever mode will apply it, so one
 * `check` shows everything, and its id (a hash of the declaration and of the
 * state it found) lets the apply that follows refuse to act on anything that
 * changed since (`./apply`).
 */

export type Environment = 'development' | 'preview' | 'production';
export type SyncMode = 'check' | 'add' | 'update' | 'replace';
export type PublishPolicy = 'publish' | 'draft';
export type PublishRequest = 'auto' | PublishPolicy;

export class SyncError extends Error {
  constructor(message: string, readonly code = 'sync_error') {
    super(message);
    this.name = 'SyncError';
  }
}

/** Where `mediaFile()` paths start, unless the caller says otherwise. */
export const DEFAULT_MEDIA_ROOT = path.join('src', 'site', 'content', 'media');
/** The media library folder for files from code that name none. */
export const DEFAULT_MEDIA_FOLDER = 'תמונות מהקוד';

export interface PlanOptions {
  environment: Environment;
  /** `--only`: types, `type/slug`, `settings`, `settings.<group>`, `entries`. Empty: everything declared. */
  scope?: string[];
  mediaRoot?: string;
}

export interface MediaPlan {
  /** The path as declared, relative to the media root. */
  file: string;
  absolute: string;
  options: MediaFileOptions & { folder: string };
  size: number | null;
  mime: string | null;
  /** A live library item with this name, folder and size: reused, not uploaded again. */
  existingId: string | null;
  /** Something wrong with the declaration of this file: what uses it is not written. */
  problem: string | null;
  /**
   * The file is fine, but this environment has no file storage that reaches
   * the site (`localFilesReachSite`). It is not uploaded, and every field that
   * uses it is held as it is (`holdWaitingFields`) until a run with storage.
   */
  waiting: string | null;
}

export type ItemState = 'missing' | 'same' | 'differs' | 'deleted' | 'extra' | 'invalid';

export interface DesiredEntry {
  slug: string;
  title: string;
  data: Record<string, unknown>;
  seo: Record<string, unknown>;
  featured: boolean;
  sortOrder?: number;
}

export interface PlanItem {
  /** `page/about`, `home`, `settings.navigation`. */
  key: string;
  kind: 'entry' | 'settings';
  type: string | null;
  slug: string | null;
  group: string | null;
  label: string;
  declared: boolean;
  state: ItemState;
  /** Fields that differ: `title`, `slug`, `data.body`, `seo`, … */
  changes: string[];
  /** Reasons the item cannot be written: invalid fields, a missing file, an unknown link. */
  problems: string[];
  warnings: string[];
  ownership: Ownership | null;
  deletion: Deletion | null;
  entryId: string | null;
  version: number | null;
  status: string | null;
  hasUnpublishedChanges: boolean;
  /** Was on the site, and someone took it off: the code does not put it back by itself. */
  unpublishedInAdmin: boolean;
  desiredStatus: DeclaredStatus | null;
  /** A singleton holding only the defaults the engine created it with. */
  scaffold: boolean;
  /** The address the entry has now, when the declaration gives it another one. */
  currentSlug: string | null;
  /** The declaration, with links and files still as markers: resolved when written. */
  desired: DesiredEntry | null;
  /** Declared settings values (markers kept). */
  values: Record<string, unknown> | null;
  /** The stored settings row, as saved. */
  stored: Record<string, unknown> | null;
  storedAt: string | null;
  /** Entries this one links to, by key (`service/plumbing`). */
  refs: string[];
  /** Files this item uses, by declared path. */
  media: string[];
  /** Live entries that link to this one now: `{ id, key }`. */
  linkedFrom: Array<{ id: string; key: string; title: string }>;
  /** A hash of what the declaration wants, for the plan id. */
  fingerprint: string;
}

export interface Plan {
  id: string;
  environment: Environment;
  scope: string[];
  managedTypes: string[];
  items: PlanItem[];
  media: MediaPlan[];
  /** Problems with the declaration or the scope; nothing is written while there are any. */
  problems: string[];
  /** Worth knowing, changes nothing. */
  notes: string[];
  /** Another run holds the lock right now. */
  lock: { runId: string; startedAt: string; expiresAt: string } | null;
  /** `seo.noindexSite` is off: the site was launched. */
  launched: boolean;
  mediaRoot: string;
}

const PENDING_MEDIA_PREFIX = 'med_pending_';

function hash(value: unknown): string {
  return createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex');
}

/** A valid-looking id that no real entry can have, for links to entries not created yet. */
export function pendingEntryId(key: string): string {
  return `ent_${hash(`pending:${key}`).slice(0, 32)}`;
}

function pendingMediaId(file: string): string {
  return `${PENDING_MEDIA_PREFIX}${hash(file).slice(0, 20)}`;
}

function parseObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function entryKey(definition: ContentTypeDefinition, slug: string): string {
  return definition.kind === 'singleton' ? definition.name : `${definition.name}/${slug}`;
}

// ── Scope ───────────────────────────────────────────────────────────────────

interface Scope {
  all: boolean;
  entries: boolean;
  settings: boolean;
  types: Set<string>;
  keys: Set<string>;
  groups: Set<string>;
}

function parseScope(selectors: string[], problems: string[]): Scope {
  const scope: Scope = { all: false, entries: false, settings: false, types: new Set(), keys: new Set(), groups: new Set() };
  const cleaned = selectors.flatMap((s) => s.split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (cleaned.length === 0 || cleaned.includes('all')) {
    scope.all = true;
    return scope;
  }
  for (const selector of cleaned) {
    if (selector === 'entries') scope.entries = true;
    else if (selector === 'settings') scope.settings = true;
    else if (selector.startsWith('settings.')) {
      const group = selector.slice('settings.'.length);
      if (!settingsGroups.some((g) => g.key === group)) problems.push(`טווח לא מוכר: "${selector}" – אין קבוצת הגדרות בשם ${group}.`);
      scope.groups.add(group);
    } else if (selector.includes('/')) {
      const [type] = selector.split('/');
      if (!getContentType(type!)) problems.push(`טווח לא מוכר: "${selector}" – אין סוג תוכן בשם ${type}.`);
      scope.keys.add(selector);
    } else {
      if (!getContentType(selector)) problems.push(`טווח לא מוכר: "${selector}". אפשר לציין סוג תוכן, type/slug, settings, settings.<קבוצה> או entries.`);
      scope.types.add(selector);
    }
  }
  return scope;
}

function entryInScope(scope: Scope, definition: ContentTypeDefinition, slug: string): boolean {
  return scope.all || scope.entries || scope.types.has(definition.name) || scope.keys.has(entryKey(definition, slug))
    || (definition.kind === 'singleton' && scope.keys.has(`${definition.name}/${definition.name}`));
}

function groupInScope(scope: Scope, group: string): boolean {
  return scope.all || scope.settings || scope.groups.has(group);
}

// ── Markers ─────────────────────────────────────────────────────────────────

export interface Resolver {
  ref(type: string, slug: string): string | null;
  media(file: string): string | null;
}

export interface Walk {
  refs: string[];
  media: string[];
  problems: string[];
}

/** Replace the markers in a value by the ids they stand for, following the field definitions. */
export function resolveFields(fields: Field[], data: Record<string, unknown>, resolver: Resolver, walk: Walk, where: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  const known = new Set(fields.map((field) => field.name));
  for (const key of Object.keys(data)) {
    if (!known.has(key)) walk.problems.push(`${where}${key}: אין שדה כזה בהגדרת התוכן.`);
  }
  for (const field of fields) {
    if (!(field.name in data)) continue;
    const value = data[field.name];
    const label = `${where}${field.name}`;
    const one = (item: unknown): unknown => {
      if (field.kind === 'relation' && isRefMarker(item)) {
        const { type, slug } = item.$ref;
        if (type !== field.to) walk.problems.push(`${label}: אפשר לקשר רק פריטים מסוג ${field.to}, ולא ${type}.`);
        walk.refs.push(getContentType(type)?.kind === 'singleton' ? type : `${type}/${slug}`);
        const id = resolver.ref(type, slug);
        if (!id) walk.problems.push(`${label}: הפריט המקושר ${type}/${slug} לא נמצא בקוד ולא במסד.`);
        return id;
      }
      if ((field.kind === 'media' || field.kind === 'gallery') && isMediaMarker(item)) {
        walk.media.push(item.$media.file);
        return resolver.media(item.$media.file);
      }
      if (isRefMarker(item) || isMediaMarker(item)) {
        walk.problems.push(`${label}: ${isRefMarker(item) ? 'ref()' : 'mediaFile()'} לא מתאים לשדה מסוג ${field.kind}.`);
        return null;
      }
      return item;
    };
    if ((field.kind === 'relation' && field.many) || field.kind === 'gallery') {
      out[field.name] = Array.isArray(value) ? value.map(one).filter((id) => id !== null) : value;
    } else if (field.kind === 'relation' || field.kind === 'media') {
      out[field.name] = one(value);
    } else if (field.kind === 'list' && Array.isArray(value)) {
      out[field.name] = value.map((item, index) => (item && typeof item === 'object' && !Array.isArray(item)
        ? resolveFields(field.of, item as Record<string, unknown>, resolver, walk, `${label}[${index}].`)
        : item));
    } else if (field.kind === 'group' && value && typeof value === 'object' && !Array.isArray(value)) {
      out[field.name] = resolveFields(field.of, value as Record<string, unknown>, resolver, walk, `${label}.`);
    } else {
      out[field.name] = one(value);
    }
  }
  return out;
}

export function resolveSeo(seo: Record<string, unknown>, resolver: Resolver, walk: Walk): Record<string, unknown> {
  const out = { ...seo };
  if (isMediaMarker(out.ogImageId)) {
    walk.media.push(out.ogImageId.$media.file);
    out.ogImageId = resolver.media(out.ogImageId.$media.file);
  }
  return out;
}

// ── Media ───────────────────────────────────────────────────────────────────

function collectMediaMarkers(value: unknown, out: Map<string, MediaFileOptions>): void {
  if (isMediaMarker(value)) {
    const { file, ...options } = value.$media;
    if (!out.has(file)) out.set(file, options);
    return;
  }
  if (Array.isArray(value)) value.forEach((item) => collectMediaMarkers(item, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => collectMediaMarkers(item, out));
}

function mediaFilesIn(value: unknown): string[] {
  const found = new Map<string, MediaFileOptions>();
  collectMediaMarkers(value, found);
  return [...found.keys()];
}

/**
 * Whether a file kept on this machine's disk (local storage, without S3)
 * reaches the site: only where the site is served from this machine too — in
 * development, or wherever both databases are files on this machine, as the
 * browser tests' databases in CI are. A hosted site reads its databases over
 * the network and never serves a file from the disk of the machine that
 * loaded the content.
 */
export function localFilesReachSite(
  environment: Environment,
  urls: { content: string; admin: string } = { content: env.CONTENT_DB_URL, admin: env.ADMIN_DB_URL },
): boolean {
  return environment === 'development' || (urls.content.startsWith('file:') && urls.admin.startsWith('file:'));
}

async function planMedia(markers: Map<string, MediaFileOptions>, root: string, environment: Environment): Promise<MediaPlan[]> {
  const out: MediaPlan[] = [];
  const mode = storageMode();
  const storageReady = mode === 's3' || (mode === 'local' && localFilesReachSite(environment));
  for (const [file, options] of markers) {
    const folder = (options.folder ?? DEFAULT_MEDIA_FOLDER).slice(0, 60);
    const plan: MediaPlan = {
      file, absolute: '', options: { ...options, folder }, size: null, mime: null, existingId: null, problem: null, waiting: null,
    };
    out.push(plan);
    const resolvedRoot = path.resolve(root);
    const absolute = path.resolve(resolvedRoot, file);
    // A declared path never leaves the media folder: the file is uploaded to a public bucket.
    if (path.isAbsolute(file) || !absolute.startsWith(`${resolvedRoot}${path.sep}`)) {
      plan.problem = `${file}: הנתיב חייב להיות בתוך ${root}.`;
      continue;
    }
    plan.absolute = absolute;
    let buffer: Buffer;
    try {
      if (!statSync(absolute).isFile()) throw new Error('not a file');
      buffer = readFileSync(absolute);
    } catch {
      plan.problem = `${file}: הקובץ לא נמצא ב-${root}.`;
      continue;
    }
    plan.size = buffer.length;
    plan.mime = sniffMime(buffer);
    if (!plan.mime) plan.problem = `${file}: סוג קובץ שאינו נתמך (JPEG, PNG, WebP, AVIF, GIF, SVG או PDF).`;
    else if (buffer.length > MAX_UPLOAD_BYTES) plan.problem = `${file}: הקובץ גדול מ-${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB.`;
    else if (plan.mime.startsWith('image/') && !options.decorative && !options.alt?.trim()) {
      plan.problem = `${file}: חסר תיאור לתמונה (alt). אם היא קישוטית בלבד, סמנו decorative: true.`;
    }
    const [existing] = await adminDb().select({ id: admin.media.id }).from(admin.media)
      .where(and(eq(admin.media.originalName, path.basename(file).slice(0, 200)), eq(admin.media.folder, folder),
        eq(admin.media.size, buffer.length), isNull(admin.media.deletedAt)))
      .limit(1);
    plan.existingId = existing?.id ?? null;
    if (!plan.existingId && !plan.problem && !storageReady) {
      plan.waiting = mode === 'local'
        ? `${file}: בסביבת ${environment} לא הוגדר אחסון קבצים (S3_*), וקובץ שנשמר במחשב הזה לא היה מגיע לאתר.`
        : `${file}: בסביבה הזו לא הוגדר אחסון קבצים (S3_*).`;
    }
  }
  return out;
}

interface Held {
  files: Set<string>;
  notes: string[];
}

/**
 * A field that uses a file still waiting for storage is held: it keeps what is
 * stored — on an entry not written yet, its default (empty) — so a run without
 * storage never takes an image off the site, and the rest of the item is
 * written as usual. The run that has storage uploads the file and fills the
 * field. A field is held whole, a list or a group included.
 *
 * `stored` is the entry's stored data; `null` for an entry not written yet.
 * Settings pass `'merged'`: a group is saved over what is stored, so a field
 * left out keeps its value.
 */
function holdWaitingFields(
  values: Record<string, unknown>,
  stored: Record<string, unknown> | null | 'merged',
  waiting: Map<string, string>,
  where: string,
  held: Held,
): Record<string, unknown> {
  const out = { ...values };
  for (const [name, value] of Object.entries(values)) {
    const files = mediaFilesIn(value).filter((file) => waiting.has(file));
    if (!files.length) continue;
    files.forEach((file) => held.files.add(file));
    delete out[name];
    let keeps = stored === 'merged';
    if (stored && stored !== 'merged' && name in stored) {
      out[name] = stored[name];
      keeps = true;
    }
    held.notes.push(`${where}${name}: ${keeps ? 'לא שונה' : 'נכתב ריק'} – הקובץ ${files.join(', ')} ממתין לאחסון קבצים.`);
  }
  return out;
}

// ── The plan ────────────────────────────────────────────────────────────────

interface Declared {
  definition: ContentTypeDefinition;
  slug: string;
  declaration: EntryDeclaration | (SingletonDeclaration & { slug?: string; renamedFrom?: string | string[] });
  row: admin.AdminEntryRow | null;
}

function validateDeclaration(content: SiteContent, problems: string[]): Array<Omit<Declared, 'row'>> {
  const out: Array<Omit<Declared, 'row'>> = [];
  for (const [type, declared] of Object.entries(content.entries ?? {})) {
    const definition = getContentType(type);
    if (!definition) {
      problems.push(`סוג תוכן לא מוכר בהצהרה: ${type}.`);
      continue;
    }
    if (definition.kind === 'singleton') {
      if (Array.isArray(declared) || !declared || typeof declared !== 'object') {
        problems.push(`${type} הוא סוג יחידני: מצהירים עליו כאובייקט אחד, לא כרשימה.`);
        continue;
      }
      out.push({ definition, slug: type, declaration: declared });
      continue;
    }
    if (!Array.isArray(declared)) {
      problems.push(`${type} הוא אוסף: מצהירים עליו כרשימה של פריטים, כל אחד עם slug.`);
      continue;
    }
    const seen = new Set<string>();
    for (const item of declared) {
      const slug = typeof item?.slug === 'string' ? item.slug.trim().toLowerCase() : '';
      if (!slug) {
        problems.push(`${type}: פריט בלי slug ("${String(item?.title ?? '')}").`);
        continue;
      }
      if (seen.has(slug)) problems.push(`${type}/${slug} מופיע פעמיים בהצהרה.`);
      seen.add(slug);
      out.push({ definition, slug, declaration: item });
    }
  }
  for (const [group, values] of Object.entries(content.settings ?? {})) {
    const definition = settingsGroups.find((g) => g.key === group);
    if (!definition) problems.push(`קבוצת הגדרות לא מוכרת בהצהרה: ${group}.`);
    else if (!values || typeof values !== 'object' || Array.isArray(values)) problems.push(`settings.${group}: צריך להיות אובייקט של שדות.`);
  }
  return out;
}

function blankItem(partial: Partial<PlanItem> & Pick<PlanItem, 'key' | 'kind' | 'label'>): PlanItem {
  return {
    type: null, slug: null, group: null, declared: true, state: 'missing', changes: [], problems: [], warnings: [],
    ownership: null, deletion: null, entryId: null, version: null, status: null, hasUnpublishedChanges: false,
    unpublishedInAdmin: false, desiredStatus: null, scaffold: false, currentSlug: null, desired: null, values: null,
    stored: null, storedAt: null, refs: [], media: [], linkedFrom: [], fingerprint: '',
    ...partial,
  };
}

export async function planContent(content: SiteContent, options: PlanOptions): Promise<Plan> {
  await ensureAdminSchema();
  const problems: string[] = [];
  const scope = parseScope(options.scope ?? [], problems);
  const mediaRoot = options.mediaRoot ?? DEFAULT_MEDIA_ROOT;
  const declaredAll = validateDeclaration(content, problems);
  const managedTypes = Object.keys(content.entries ?? {}).filter((type) => Boolean(getContentType(type)));
  const notes: string[] = [];
  for (const type of scope.types) {
    if (getContentType(type) && !managedTypes.includes(type)) {
      notes.push(`סוג התוכן ${type} אינו מנוהל בקוד (אינו מופיע ב-entries של ההצהרה), ולכן לא ישתנה.`);
    }
  }

  // Every entry of the managed types, deleted ones included, and their history.
  const rows = managedTypes.length
    ? await adminDb().select().from(admin.entries).where(inArray(admin.entries.type, managedTypes))
    : [];
  const versions = await loadVersions(rows.map((row) => row.id));
  const historyOf = (row: admin.AdminEntryRow): VersionRow[] => versions.get(row.id) ?? [];

  // ── Which row each declared entry is ──
  const declared: Declared[] = declaredAll.map((item) => ({ ...item, row: null }));
  const claimed = new Set<string>();
  const liveBySlug = new Map<string, admin.AdminEntryRow>();
  for (const row of rows) if (!row.deletedAt) liveBySlug.set(`${row.type}/${row.slug}`, row);
  for (const item of declared) {
    const row = liveBySlug.get(`${item.definition.name}/${item.slug}`);
    if (row) {
      item.row = row;
      claimed.add(row.id);
    }
  }
  for (const item of declared) {
    if (item.row || item.definition.kind === 'singleton') continue;
    const former = item.declaration.renamedFrom;
    for (const slug of (Array.isArray(former) ? former : former ? [former] : [])) {
      const row = liveBySlug.get(`${item.definition.name}/${slug}`);
      if (row && !claimed.has(row.id)) {
        item.row = row;
        claimed.add(row.id);
        break;
      }
    }
  }
  for (const item of declared) {
    if (item.row || item.definition.kind === 'singleton') continue;
    // An address it used to have: renamed in the admin, or deleted. A live one wins.
    const candidates = rows
      .filter((row) => row.type === item.definition.name && !claimed.has(row.id) && addressesOf(row, historyOf(row)).has(item.slug))
      .sort((a, b) => Number(Boolean(a.deletedAt)) - Number(Boolean(b.deletedAt)) || b.updatedAt.getTime() - a.updatedAt.getTime());
    const row = candidates[0];
    if (row) {
      item.row = row;
      claimed.add(row.id);
    }
  }

  // ── How links and files resolve ──
  const declaredByKey = new Map(declared.map((item) => [entryKey(item.definition, item.slug), item]));
  const liveByKey = new Map<string, admin.AdminEntryRow>();
  for (const row of rows) {
    if (row.deletedAt) continue;
    const definition = getContentType(row.type);
    if (definition) liveByKey.set(entryKey(definition, row.slug), row);
  }
  const outsideCache = new Map<string, string | null>();
  const outside: string[] = [];
  const resolver: Resolver = {
    ref(type, slug) {
      const definition = getContentType(type);
      if (!definition) return null;
      const key = entryKey(definition, slug);
      const target = declaredByKey.get(key);
      if (target) return target.row && !target.row.deletedAt ? target.row.id : pendingEntryId(key);
      const live = liveByKey.get(key);
      if (live) return live.id;
      if (!outsideCache.has(key)) outside.push(key);
      return outsideCache.get(key) ?? null;
    },
    media: (file) => mediaById.get(file) ?? pendingMediaId(file),
  };

  // Links to entries of types the declaration does not manage are looked up on their own.
  const mediaMarkers = new Map<string, MediaFileOptions>();
  const inScope = declared.filter((item) => entryInScope(scope, item.definition, item.slug));
  for (const item of inScope) collectMediaMarkers(item.declaration, mediaMarkers);
  for (const [group, values] of Object.entries(content.settings ?? {})) if (groupInScope(scope, group)) collectMediaMarkers(values, mediaMarkers);
  const media = await planMedia(mediaMarkers, mediaRoot, options.environment);
  const mediaById = new Map<string, string>();
  for (const plan of media) if (plan.existingId) mediaById.set(plan.file, plan.existingId);
  const mediaProblem = new Map(media.filter((m) => m.problem).map((m) => [m.file, m.problem!]));
  const mediaWaiting = new Map(media.filter((m) => m.waiting).map((m) => [m.file, m.waiting!]));

  const collectOutside = async () => {
    // A first pass collects links to unmanaged types; they are read once, then resolved.
    for (const item of inScope) {
      const walk: Walk = { refs: [], media: [], problems: [] };
      resolveFields(item.definition.fields, item.declaration.data ?? {}, resolver, walk, '');
    }
    for (const key of outside.splice(0)) {
      const [type, slug] = key.includes('/') ? key.split('/') : [key, key];
      const [row] = await adminDb().select({ id: admin.entries.id }).from(admin.entries)
        .where(and(eq(admin.entries.type, type!), eq(admin.entries.slug, slug!), isNull(admin.entries.deletedAt))).limit(1);
      outsideCache.set(key, row?.id ?? null);
    }
  };
  await collectOutside();

  const items: PlanItem[] = [];

  // ── Declared entries ──
  for (const item of inScope) {
    const { definition, slug, declaration, row } = item;
    const key = entryKey(definition, slug);
    const walk: Walk = { refs: [], media: [], problems: [] };
    const live = row && !row.deletedAt ? row : null;
    const held: Held = { files: new Set(), notes: [] };
    const declaredData = holdWaitingFields((declaration.data ?? {}) as Record<string, unknown>, live ? parseObject(live.data) : null, mediaWaiting, 'data.', held);
    const declaredSeo = holdWaitingFields((declaration.seo ?? {}) as Record<string, unknown>, live ? parseObject(live.seo) : null, mediaWaiting, 'seo.', held);
    // The defaults hold only known fields, so an unknown name is always the declaration's.
    const data = resolveFields(definition.fields, { ...defaultDataFor(definition.fields), ...declaredData }, resolver, walk, 'data.');
    const seo = resolveSeo(declaredSeo, resolver, walk);
    const desiredStatus: DeclaredStatus = declaration.status === 'draft' ? 'draft' : 'published';
    const input = {
      slug: definition.kind === 'singleton' ? definition.name : slug,
      title: declaration.title,
      data,
      seo,
      featured: declaration.featured ?? false,
      ...(declaration.sortOrder !== undefined ? { sortOrder: declaration.sortOrder } : {}),
    };
    const problemsHere = [...walk.problems];
    for (const file of walk.media) if (mediaProblem.has(file)) problemsHere.push(mediaProblem.get(file)!);
    const parsed = entrySchema(definition).safeParse(input);
    let desiredData = data;
    let desiredSeo = seo;
    let desiredTitle = typeof declaration.title === 'string' ? declaration.title.trim() : '';
    if (!parsed.success) {
      for (const [field, message] of Object.entries(fieldErrors(parsed.error))) problemsHere.push(`${field}: ${message}`);
    } else {
      desiredData = sanitizeData(definition.fields, parsed.data.data);
      desiredSeo = (parsed.data.seo ?? {}) as Record<string, unknown>;
      desiredTitle = parsed.data.title;
    }
    if (definition.kind !== 'singleton') {
      const pathname = entryPath(definition, slug);
      if (pathname && isReservedPath(pathname)) problemsHere.push(`הכתובת ${pathname} שמורה למערכת או לעמוד קבוע באתר.`);
    }
    const desired: DesiredEntry = { slug: input.slug, title: desiredTitle, data: desiredData, seo: desiredSeo, featured: input.featured, ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}) };
    // A required field held empty is a problem; the note says why it is empty.
    if (problemsHere.length) problemsHere.push(...held.notes);
    const planItem = blankItem({
      key, kind: 'entry', type: definition.name, slug: definition.kind === 'singleton' ? null : slug,
      label: desiredTitle || key, desiredStatus, refs: [...new Set(walk.refs)], media: [...new Set([...walk.media, ...held.files])],
      problems: problemsHere, warnings: problemsHere.length ? [] : held.notes,
      // The markers stay in what is written: links and files are resolved again at that moment.
      desired: { ...desired, data: { ...defaultDataFor(definition.fields), ...declaredData }, seo: declaredSeo },
      fingerprint: hash({ desired, desiredStatus }),
    });

    if (row) {
      const history = historyOf(row);
      planItem.entryId = row.id;
      planItem.version = row.version;
      planItem.status = row.status;
      planItem.hasUnpublishedChanges = row.hasUnpublishedChanges;
      planItem.unpublishedInAdmin = !row.deletedAt && row.status === 'draft' && row.publishedAt !== null;
      planItem.ownership = entryOwnership(row, history);
      planItem.deletion = deletionOf(row, history);
      if (!row.deletedAt && row.slug !== desired.slug) planItem.currentSlug = row.slug;
      if (definition.kind === 'singleton') {
        planItem.scaffold = isUntouchedScaffold(row, history, { title: definition.label.singular, data: defaultDataFor(definition.fields) });
      }
    }

    if (problemsHere.length) planItem.state = 'invalid';
    else if (!row || planItem.scaffold) planItem.state = 'missing';
    else if (row.deletedAt) planItem.state = 'deleted';
    else {
      const current = { title: row.title, slug: row.slug, data: parseObject(row.data), seo: parseObject(row.seo), featured: row.featured, sortOrder: row.sortOrder };
      const changes: string[] = [];
      if (current.title !== desired.title) changes.push('title');
      if (definition.kind !== 'singleton' && current.slug !== desired.slug) changes.push('slug');
      const fieldNames = new Set([...Object.keys(desired.data), ...Object.keys(current.data)]);
      for (const name of fieldNames) {
        if (canonical(desired.data[name] ?? null) !== canonical(current.data[name] ?? null)) changes.push(`data.${name}`);
      }
      if (canonical(desired.seo) !== canonical(current.seo)) changes.push('seo');
      if (desired.featured !== current.featured) changes.push('featured');
      if (desired.sortOrder !== undefined && desired.sortOrder !== current.sortOrder) changes.push('sortOrder');
      planItem.changes = changes;
      planItem.state = changes.length ? 'differs' : 'same';
    }
    items.push(planItem);
  }

  // ── Extra entries: in a managed type, not in the declaration ──
  const relationRows = rows.length
    ? await adminDb().select().from(admin.entryRelations).where(inArray(admin.entryRelations.toId, rows.filter((r) => !r.deletedAt).map((r) => r.id)))
    : [];
  const liveById = new Map(rows.filter((row) => !row.deletedAt).map((row) => [row.id, row]));
  const linkers = new Map<string, Array<{ id: string; key: string; title: string }>>();
  const unmanagedLinkers = relationRows.filter((rel) => !liveById.has(rel.fromId)).map((rel) => rel.fromId);
  const unmanagedRows = unmanagedLinkers.length
    ? await adminDb().select().from(admin.entries).where(and(inArray(admin.entries.id, [...new Set(unmanagedLinkers)]), isNull(admin.entries.deletedAt)))
    : [];
  const anyById = new Map([...liveById, ...unmanagedRows.map((row) => [row.id, row] as const)]);
  for (const rel of relationRows) {
    const from = anyById.get(rel.fromId);
    if (!from) continue;
    const definition = getContentType(from.type);
    const list = linkers.get(rel.toId) ?? [];
    if (!list.some((entry) => entry.id === from.id)) list.push({ id: from.id, key: definition ? entryKey(definition, from.slug) : `${from.type}/${from.slug}`, title: from.title });
    linkers.set(rel.toId, list);
  }
  for (const planItem of items) if (planItem.entryId) planItem.linkedFrom = linkers.get(planItem.entryId) ?? [];

  const settingsRows = await adminDb().select().from(admin.settings);
  // The settings as they will be after this run: declared groups with the declared values.
  const finalSettings = new Map(settingsRows.filter((s) => !s.key.startsWith('__')).map((s) => [s.key, s.value]));
  for (const [group, values] of Object.entries(content.settings ?? {})) {
    if (!groupInScope(scope, group) || !values || typeof values !== 'object') continue;
    finalSettings.set(group, JSON.stringify({ ...parseObject(finalSettings.get(group)), ...values }));
  }
  for (const row of rows) {
    if (row.deletedAt || claimed.has(row.id)) continue;
    const definition = getContentType(row.type);
    if (!definition || definition.kind === 'singleton') continue;
    if (!entryInScope(scope, definition, row.slug)) continue;
    const history = historyOf(row);
    const pathname = entryPath(definition, row.slug);
    const mentionedIn = pathname
      ? [...finalSettings].filter(([, value]) => value.includes(`"${pathname}"`)).map(([key]) => settingsGroups.find((g) => g.key === key)?.label ?? key)
      : [];
    items.push(blankItem({
      key: entryKey(definition, row.slug), kind: 'entry', type: row.type, slug: row.slug, label: row.title, declared: false,
      state: 'extra', entryId: row.id, version: row.version, status: row.status, hasUnpublishedChanges: row.hasUnpublishedChanges,
      unpublishedInAdmin: row.status === 'draft' && row.publishedAt !== null,
      ownership: entryOwnership(row, history), linkedFrom: linkers.get(row.id) ?? [],
      warnings: mentionedIn.length ? [`הכתובת ${pathname} מופיעה ב: ${mentionedIn.join(', ')}.`] : [],
      fingerprint: hash({ extra: row.id }),
    }));
  }

  // ── Settings groups ──
  for (const [group, values] of Object.entries(content.settings ?? {})) {
    const definition = settingsGroups.find((g) => g.key === group);
    if (!definition || !groupInScope(scope, group) || !values || typeof values !== 'object') continue;
    const row = settingsRows.find((s) => s.key === group) ?? null;
    const stored = row ? parseObject(row.value) : null;
    const defaults = (siteSettingsDefaults as unknown as Record<string, Record<string, unknown>>)[group] ?? {};
    const held: Held = { files: new Set(), notes: [] };
    const managed = holdWaitingFields(values, 'merged', mediaWaiting, '', held);
    const walk: Walk = { refs: [], media: [], problems: [] };
    const resolved = resolveFields(definition.fields, managed, resolver, walk, '');
    for (const file of walk.media) if (mediaProblem.has(file)) walk.problems.push(mediaProblem.get(file)!);
    const schema = objectSchema(definition.fields);
    const currentParsed = schema.safeParse({ ...defaults, ...(stored ?? {}) });
    const desiredParsed = schema.safeParse({ ...defaults, ...(stored ?? {}), ...resolved });
    if (!desiredParsed.success) {
      for (const [field, message] of Object.entries(fieldErrors(desiredParsed.error))) walk.problems.push(`${field}: ${message}`);
    }
    const current = currentParsed.success ? currentParsed.data : { ...defaults, ...(stored ?? {}) };
    const desired = desiredParsed.success ? desiredParsed.data : resolved;
    const changes = Object.keys(managed).filter((name) => canonical(desired[name] ?? null) !== canonical(current[name] ?? null));
    const planItem = blankItem({
      key: `settings.${group}`, kind: 'settings', group, label: definition.label, values: managed, stored,
      storedAt: row ? row.updatedAt.toISOString() : null, problems: walk.problems, media: [...new Set([...walk.media, ...held.files])],
      changes, warnings: held.notes,
      ownership: row ? { owner: isCodeActor(row.updatedBy) ? 'code' : 'admin', by: row.updatedBy, at: row.updatedAt.toISOString(), how: 'edited' } : null,
      fingerprint: hash({ group, values: Object.fromEntries(Object.keys(managed).map((name) => [name, desired[name]])) }),
    });
    planItem.state = walk.problems.length ? 'invalid' : changes.length === 0 ? 'same' : row ? 'differs' : 'missing';
    items.push(planItem);
  }

  // A link to an entry that will not exist is a problem of the entry that links.
  for (const planItem of items) {
    if (planItem.kind !== 'entry' || !planItem.declared) continue;
    for (const target of planItem.refs) {
      const targetItem = items.find((other) => other.key === target && other.declared);
      if (targetItem?.state === 'invalid') planItem.warnings.push(`מקשר ל-${target}, שלא ייכתב בגלל בעיה בו.`);
      if (targetItem?.state === 'deleted' && !targetItem.deletion?.byCode) {
        planItem.warnings.push(`מקשר ל-${target}, שנמחק בממשק הניהול: הקישור יושמט אלא אם ${target} ייווצר מחדש (force).`);
      }
    }
  }

  for (const key of scope.keys) {
    const [type, slug] = key.split('/');
    const definition = getContentType(type!);
    const wanted = definition ? entryKey(definition, slug!) : key;
    if (definition && !items.some((item) => item.key === wanted)) {
      problems.push(`טווח: ${key} לא נמצא – לא בהצהרה ולא במסד${managedTypes.includes(type!) ? '' : ` (הסוג ${type} אינו מנוהל בקוד)`}.`);
    }
  }

  let launched = false;
  const seoRow = settingsRows.find((s) => s.key === 'seo');
  if (seoRow) launched = parseObject(seoRow.value).noindexSite === false;

  const id = hash({
    v: 1,
    scope: [...(options.scope ?? [])].flatMap((s) => s.split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean).sort(),
    items: items.map((item) => ({
      key: item.key, state: item.state, fp: item.fingerprint, owner: item.ownership?.owner ?? null, by: item.ownership?.by ?? null,
      deletedBy: item.deletion?.by ?? null, id: item.entryId, version: item.version, status: item.status,
      unpublished: item.hasUnpublishedChanges, at: item.storedAt, links: item.linkedFrom.map((l) => l.id).sort(),
    })),
    media: media.map((m) => ({ file: m.file, size: m.size, existing: m.existingId })),
  }).slice(0, 12);

  return {
    id, environment: options.environment, scope: [...(options.scope ?? [])], managedTypes, items, media, problems, notes,
    lock: await readLock(), launched, mediaRoot,
  };
}

// ── What a mode does with each item ─────────────────────────────────────────

export type Action = 'create' | 'update' | 'recreate' | 'publish' | 'remove' | 'none';
export type Outcome =
  | 'create' | 'update' | 'recreate' | 'publish' | 'remove'
  | 'unchanged' | 'exists' | 'protected' | 'deleted-in-admin' | 'deferred' | 'in-use' | 'not-in-code' | 'invalid';

export interface Decision {
  item: PlanItem;
  action: Action;
  /** Publish the entry after writing it (or, for `publish`, only that). */
  publish: boolean;
  /** This decision goes past a protection, because `force` was given. */
  forced: boolean;
  outcome: Outcome;
  reason: string;
}

export interface DecideOptions {
  mode: Exclude<SyncMode, 'check'>;
  force: boolean;
  policy: PublishPolicy;
}

function describeOwner(item: PlanItem): string {
  const by = item.ownership?.by || 'לא ידוע';
  const at = item.ownership?.at ? ` (${item.ownership.at.slice(0, 10)})` : '';
  return item.ownership?.how === 'created' ? `נוצר בממשק הניהול על ידי ${by}${at}` : `נערך בממשק הניהול על ידי ${by}${at}`;
}

export function decide(plan: Plan, options: DecideOptions): Decision[] {
  const { mode, force, policy } = options;
  const decisions: Decision[] = [];
  const none = (item: PlanItem, outcome: Outcome, reason: string): Decision => ({ item, action: 'none', publish: false, forced: false, outcome, reason });

  const publishAfterWrite = (item: PlanItem): { publish: boolean; note: string } => {
    if (item.kind !== 'entry') return { publish: false, note: '' };
    if (policy === 'draft') return { publish: false, note: 'נשמר כטיוטה (מצב טיוטה)' };
    if (item.desiredStatus !== 'published') return { publish: false, note: 'טיוטה לפי ההצהרה' };
    if (item.unpublishedInAdmin && !force) return { publish: false, note: 'הוסר מהאתר אחרי שפורסם (בממשק הניהול או בביטול ריצה); הקוד לא מחזיר אותו לאתר בעצמו' };
    return { publish: true, note: '' };
  };

  for (const item of plan.items) {
    if (!item.declared) continue;
    if (item.state === 'invalid') {
      decisions.push(none(item, 'invalid', item.problems.join(' · ')));
      continue;
    }
    const isAdmin = item.ownership?.owner === 'admin';
    if (item.kind === 'settings') {
      if (item.state === 'same') decisions.push(none(item, 'unchanged', 'זהה לקוד'));
      else if (policy === 'draft') decisions.push(none(item, 'deferred', 'להגדרות אין טיוטה; במצב טיוטה הן לא משתנות'));
      else if (item.state === 'missing') decisions.push({ item, action: 'create', publish: false, forced: false, outcome: 'create', reason: 'לא נשמרו עדיין' });
      else if (mode === 'add') decisions.push(none(item, 'exists', 'קיים במסד; add לא מעדכן'));
      else if (isAdmin && !force) decisions.push(none(item, 'protected', `נשמר בממשק הניהול על ידי ${item.ownership?.by} (${item.storedAt?.slice(0, 10)})`));
      else decisions.push({ item, action: 'update', publish: false, forced: isAdmin, outcome: 'update', reason: item.changes.join(', ') });
      continue;
    }
    switch (item.state) {
      case 'missing': {
        const { publish, note } = publishAfterWrite(item);
        decisions.push({ item, action: 'create', publish, forced: false, outcome: 'create', reason: note || (item.scaffold ? 'עמוד יחידני ריק' : 'חסר במסד') });
        break;
      }
      case 'deleted': {
        const byAdmin = !item.deletion?.byCode;
        if (mode === 'add' && !byAdmin) {
          const { publish, note } = publishAfterWrite(item);
          decisions.push({ item, action: 'recreate', publish, forced: false, outcome: 'recreate', reason: note || 'הוסר קודם מהקוד' });
        } else if (byAdmin && !force) {
          decisions.push(none(item, 'deleted-in-admin', `נמחק בממשק הניהול על ידי ${item.deletion?.by} (${item.deletion?.at.slice(0, 10)}); לא נוצר מחדש`));
        } else {
          const { publish, note } = publishAfterWrite(item);
          decisions.push({ item, action: 'recreate', publish, forced: byAdmin, outcome: 'recreate', reason: note || (byAdmin ? 'נמחק בממשק הניהול' : 'הוסר קודם מהקוד') });
        }
        break;
      }
      case 'same': {
        const live = item.status === 'published' && !item.hasUnpublishedChanges;
        const wanted = policy === 'publish' && item.desiredStatus === 'published' && !live;
        if (!wanted) {
          decisions.push(none(item, 'unchanged', item.desiredStatus === 'draft' && item.status === 'published' ? 'זהה לקוד (מוגדר כטיוטה בקוד אך מפורסם באתר; לא מוסר)' : 'זהה לקוד'));
        } else if (mode === 'add') {
          decisions.push(none(item, 'exists', 'קיים במסד; add לא מפרסם פריטים קיימים'));
        } else if (isAdmin && !force) {
          decisions.push(none(item, 'protected', `${describeOwner(item)}; לא פורסם`));
        } else if (item.unpublishedInAdmin && !force) {
          decisions.push(none(item, 'protected', 'הוסר מהאתר אחרי שפורסם (בממשק הניהול או בביטול ריצה); הקוד לא מחזיר אותו לאתר בעצמו'));
        } else {
          decisions.push({ item, action: 'publish', publish: true, forced: isAdmin || item.unpublishedInAdmin, outcome: 'publish', reason: 'התוכן זהה; ממתין לפרסום' });
        }
        break;
      }
      case 'differs': {
        if (mode === 'add') {
          decisions.push(none(item, 'exists', `קיים במסד ושונה מהקוד (${item.changes.join(', ')}); add לא מעדכן`));
        } else if (isAdmin && !force) {
          decisions.push(none(item, 'protected', `${describeOwner(item)}; שונה: ${item.changes.join(', ')}`));
        } else if (policy === 'draft' && item.status === 'published' && item.changes.includes('slug')) {
          decisions.push(none(item, 'deferred', 'שינוי כתובת של עמוד מפורסם משנה את האתר; לא במצב טיוטה'));
        } else {
          const { publish, note } = publishAfterWrite(item);
          decisions.push({ item, action: 'update', publish, forced: isAdmin, outcome: 'update', reason: [item.changes.join(', '), note].filter(Boolean).join(' · ') });
        }
        break;
      }
      default:
        break;
    }
  }

  // Extra entries, once it is known which declared entries are rewritten and
  // what they will link to.
  const rewritten = new Map(decisions.filter((d) => d.action !== 'none' && d.action !== 'publish').map((d) => [d.item.entryId, d.item]));
  const removing = new Set<string>();
  const extras = plan.items.filter((item) => !item.declared);
  for (const item of extras) {
    if (mode !== 'replace') {
      decisions.push(none(item, 'not-in-code', item.ownership?.owner === 'admin' ? describeOwner(item) : 'נוצר מהקוד ואינו מופיע בו עוד'));
      continue;
    }
    const isAdmin = item.ownership?.owner === 'admin';
    if (isAdmin && !force) {
      decisions.push(none(item, 'protected', `${describeOwner(item)}; לא מופיע בקוד`));
      continue;
    }
    if (policy === 'draft' && item.status === 'published') {
      decisions.push(none(item, 'deferred', 'מפורסם באתר; במצב טיוטה לא מורידים תוכן מהאתר'));
      continue;
    }
    removing.add(item.entryId!);
    decisions.push({ item, action: 'remove', publish: false, forced: isAdmin, outcome: 'remove', reason: isAdmin ? describeOwner(item) : 'נוצר מהקוד ואינו מופיע בו עוד' });
  }
  // An entry that something staying on the site still links to is not removed without force.
  for (const decision of decisions) {
    if (decision.action !== 'remove') continue;
    const item = decision.item;
    const stillLinking = item.linkedFrom.filter((link) => {
      if (removing.has(link.id)) return false;
      const writer = rewritten.get(link.id);
      if (writer) return writer.refs.includes(item.key);
      return true;
    });
    if (stillLinking.length && !force) {
      decision.action = 'none';
      decision.outcome = 'in-use';
      decision.reason = `מקושר מ: ${stillLinking.map((l) => l.key).join(', ')}`;
      removing.delete(item.entryId!);
    } else if (stillLinking.length) {
      decision.forced = true;
      decision.reason = `${decision.reason}; הקישורים מ-${stillLinking.map((l) => l.key).join(', ')} יישארו שבורים`;
    }
  }
  return decisions;
}

export function resolvePublishPolicy(requested: PublishRequest, environment: Environment, launched: boolean): { policy: PublishPolicy; reason: string } {
  if (requested === 'publish') return { policy: 'publish', reason: 'נבחר פרסום' };
  if (requested === 'draft') return { policy: 'draft', reason: 'נבחרה טיוטה' };
  if (environment !== 'production') return { policy: 'publish', reason: `ברירת המחדל בסביבת ${environment}` };
  return launched
    ? { policy: 'draft', reason: 'ברירת המחדל באתר חי שהושק: טיוטה, לבדיקה ופרסום בממשק (לפרסום מיידי: publish)' }
    : { policy: 'publish', reason: 'ברירת המחדל באתר שעוד לא הושק' };
}

/** For tests and the report: the items a mode would write. */
export function writes(decisions: Decision[]): Decision[] {
  return decisions.filter((decision) => decision.action !== 'none');
}

export { PENDING_MEDIA_PREFIX };

/**
 * A check: the plan, and what `update` and `replace` would do with it — the
 * one report that shows everything, writing nothing.
 */
export async function checkContent(
  content: SiteContent,
  options: PlanOptions & { publish?: PublishRequest },
): Promise<{ plan: Plan; policy: { policy: PublishPolicy; reason: string }; update: Decision[]; replace: Decision[] }> {
  const plan = await planContent(content, options);
  const policy = resolvePublishPolicy(options.publish ?? 'auto', options.environment, plan.launched);
  return {
    plan,
    policy,
    update: decide(plan, { mode: 'update', force: false, policy: policy.policy }),
    replace: decide(plan, { mode: 'replace', force: false, policy: policy.policy }),
  };
}
