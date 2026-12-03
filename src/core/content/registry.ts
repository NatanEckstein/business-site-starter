import { contentTypes } from '@site/content-types';
import { staticRoutes } from '@site/routes';
import type { ContentTypeDefinition } from './types';
import { walkFields, type Field } from './fields';

/**
 * The content-type registry.
 *
 * `src/site/content-types/index.ts` is the single place a site declares what it
 * holds. The core reads it through here and never anywhere else, which keeps
 * the dependency pointing one way: site → core for behaviour, core → site for
 * this one declaration.
 */

const RESERVED_TYPE_NAMES = new Set(['settings', 'media', 'submissions', 'redirects', 'api', 'admin', 'new']);
const RESERVED_FIELD_NAMES = new Set(['id', 'slug', 'title', 'status', 'seo', 'type', 'sortOrder', 'featured']);

/**
 * First path segments the engine owns: its routes under `src/app`, Next's own
 * build files, the bundled webfonts in `public/`, and the well-known files.
 * No content type may route there and no entry may take an address there.
 */
export const RESERVED_PATH_SEGMENTS = new Set([
  'admin', 'api', '_next', 'og', 'qa', 'fonts', 'favicon.ico',
  'sitemap.xml', 'robots.txt', '.well-known',
]);

/**
 * Engine pages whose narrative text comes from a `page` entry at the same
 * address, so that address stays open to that entry: `/accessibility` renders
 * the statement built from Settings under the text of the `accessibility` page.
 */
export const SYSTEM_PAGE_PATHS: readonly string[] = ['/accessibility'];

/**
 * Whether an address belongs to the engine or to a designed page rather than
 * to an entry: a reserved first segment, or a static route in
 * `src/site/routes.ts` (a page file there would shadow the entry, and the
 * entry could never be reached).
 */
export function isReservedPath(path: string): boolean {
  const first = path.split('/').filter(Boolean)[0];
  if (first && RESERVED_PATH_SEGMENTS.has(first)) return true;
  return path !== '/' && staticRoutes.includes(path) && !SYSTEM_PAGE_PATHS.includes(path);
}

export interface RegistryProblem {
  type: string;
  message: string;
}

/**
 * Structural validation of the registry. Run by `npm run site:check`, by the
 * tests, and by the admin System screen — so a malformed definition is caught
 * before it reaches a visitor.
 */
export function validateRegistry(definitions: ContentTypeDefinition[] = contentTypes): RegistryProblem[] {
  const problems: RegistryProblem[] = [];
  const names = new Set<string>();
  const routes = new Map<string, string>();

  for (const definition of definitions) {
    const { name } = definition;
    const add = (message: string) => problems.push({ type: name, message });

    if (!/^[a-z][a-z0-9-]*$/.test(name)) add('שם הסוג חייב להיות באנגלית קטנה, ספרות ומקפים בלבד.');
    if (RESERVED_TYPE_NAMES.has(name)) add(`השם "${name}" שמור למערכת.`);
    if (names.has(name)) add('שם הסוג מופיע יותר מפעם אחת.');
    names.add(name);

    if (!definition.label?.singular || !definition.label?.plural) add('חסרות תוויות בעברית (יחיד/רבים).');
    if (definition.kind === 'singleton' && definition.maxEntries && definition.maxEntries !== 1) {
      add('סוג יחידני מוגבל לפריט אחד.');
    }

    if (definition.route) {
      const { pattern } = definition.route;
      if (!pattern.startsWith('/')) add('נתיב חייב להתחיל ב-/.');
      const first = pattern.split('/').filter(Boolean)[0];
      if (first && first !== '[slug]' && RESERVED_PATH_SEGMENTS.has(first)) add(`הנתיב ${pattern} מתחיל בכתובת ששמורה למערכת (/${first}).`);
      if (definition.kind === 'collection' && !pattern.includes('[slug]')) {
        add('נתיב של אוסף חייב לכלול [slug].');
      }
      if (definition.kind === 'singleton' && pattern.includes('[')) {
        add('נתיב של סוג יחידני חייב להיות קבוע, בלי פרמטרים.');
      }
      const existing = routes.get(pattern);
      if (existing) add(`הנתיב ${pattern} כבר בשימוש על ידי "${existing}".`);
      routes.set(pattern, name);
    }

    const fieldNames = new Set<string>();
    for (const field of definition.fields) {
      if (RESERVED_FIELD_NAMES.has(field.name)) add(`שם השדה "${field.name}" שמור למערכת.`);
      if (fieldNames.has(field.name)) add(`השדה "${field.name}" מוגדר פעמיים.`);
      fieldNames.add(field.name);
    }

    walkFields(definition.fields, (field, path) => {
      const where = path.join('.');
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(field.name)) add(`שם שדה לא תקין: ${where}`);
      if (!field.label) add(`חסרה תווית לשדה ${where}`);
      if (field.kind === 'relation') {
        const target = definitions.find((d) => d.name === field.to);
        if (!target) add(`השדה ${where} מפנה לסוג תוכן שלא קיים: ${field.to}`);
      }
      if (field.kind === 'select' || field.kind === 'multiselect') {
        if (!field.options?.length) add(`לשדה ${where} אין אפשרויות בחירה.`);
      }
      if (field.showWhen) {
        const sibling = definition.fields.find((f) => f.name === field.showWhen!.field);
        if (!sibling) add(`השדה ${where} תלוי בשדה שלא קיים: ${field.showWhen.field}`);
      }
    });

    const titleField = definition.titleField;
    if (titleField && !definition.fields.some((f) => f.name === titleField)) {
      add(`titleField מפנה לשדה שלא קיים: ${titleField}`);
    }

    for (const key of definition.admin?.listFields ?? []) {
      if (!definition.fields.some((f) => f.name === key) && !['status', 'updatedAt', 'publishedAt', 'sortOrder', 'featured', 'title', 'slug'].includes(key)) {
        add(`listFields מפנה לשדה שלא קיים: ${key}`);
      }
    }

    for (const key of [definition.seo?.titleFrom, definition.seo?.descriptionFrom, definition.seo?.imageFrom]) {
      if (key && !definition.fields.some((f) => f.name === key)) add(`הגדרת SEO מפנה לשדה שלא קיים: ${key}`);
    }
  }

  return problems;
}

let cache: Map<string, ContentTypeDefinition> | null = null;

function index(): Map<string, ContentTypeDefinition> {
  if (!cache) {
    const problems = validateRegistry(contentTypes);
    if (problems.length) {
      throw new Error(
        `הגדרות סוגי התוכן אינן תקינות:\n${problems.map((p) => `  - [${p.type}] ${p.message}`).join('\n')}`,
      );
    }
    cache = new Map(contentTypes.map((d) => [d.name, d]));
  }
  return cache;
}

export function allContentTypes(): ContentTypeDefinition[] {
  return [...index().values()];
}

export function getContentType(name: string): ContentTypeDefinition | undefined {
  return index().get(name);
}

export function requireContentType(name: string): ContentTypeDefinition {
  const definition = index().get(name);
  if (!definition) throw new Error(`סוג תוכן לא מוכר: ${name}`);
  return definition;
}

export function titleFieldOf(definition: ContentTypeDefinition): string {
  return definition.titleField ?? 'title';
}

/** Types that produce their own URL, i.e. can appear in the sitemap. */
export function routableTypes(): ContentTypeDefinition[] {
  return allContentTypes().filter((d) => Boolean(d.route));
}

/** Build the public path of an entry from its type's route pattern. */
export function entryPath(definition: ContentTypeDefinition, slug: string): string | null {
  if (!definition.route) return null;
  return definition.route.pattern.replace('[slug]', slug);
}

/** Every media field path in a type — used by export and by media usage counts. */
export function mediaFieldNames(definition: ContentTypeDefinition): string[] {
  const out: string[] = [];
  walkFields(definition.fields, (field: Field, path) => {
    if (field.kind === 'media' || field.kind === 'gallery') out.push(path.join('.'));
  });
  return out;
}

/** Test seam: drop the cached, validated registry. */
export function resetRegistryCache(): void {
  cache = null;
}
