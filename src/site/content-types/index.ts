import type { ContentTypeDefinition } from '@core/content/types';
import { home } from './home';
import { page } from './page';
import { service } from './service';
import { post } from './post';
import { category } from './category';
import { contact } from './contact';

/**
 * THE CONTENT REGISTRY.
 *
 * This array is the entire answer to "what does this website hold?". Adding an
 * entry here gives you an admin section, a validated editor, drafts and
 * publishing, version history, an API resource, SEO handling and export
 * coverage — with no change anywhere in `src/core`.
 *
 * To add a type:
 *   1. create `src/site/content-types/<name>.ts` and export a definition;
 *   2. import it here and add it to the array;
 *   3. run `npm run site:check`;
 *   4. render it — a route file under `src/app/(site)/` for types with a
 *      `route`, or a section component for types that appear inside other pages.
 *
 * The order here is the order of the admin sidebar.
 */
export const contentTypes: ContentTypeDefinition[] = [
  home,
  page,
  service,
  post,
  category,
  contact,
];

export { home, page, service, post, category, contact };
