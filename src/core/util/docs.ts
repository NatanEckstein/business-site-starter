import 'server-only';

/**
 * A guide of this repository, as a link the owner can open: on GitHub, where
 * the host says which repository it deployed (Vercel's system variables, at
 * build time and at run time); `null` elsewhere, and the screen shows the
 * file's path instead. Nothing here is a secret: the names are the
 * repository's own.
 */
export function docsLink(file: string): string | null {
  const owner = process.env.VERCEL_GIT_REPO_OWNER ?? '';
  const slug = process.env.VERCEL_GIT_REPO_SLUG ?? '';
  const safe = /^[A-Za-z0-9_.-]+$/;
  if (process.env.VERCEL_GIT_PROVIDER !== 'github' || !safe.test(owner) || !safe.test(slug)) return null;
  return `https://github.com/${owner}/${slug}/blob/HEAD/${file}`;
}
