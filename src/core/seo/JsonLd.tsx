import { jsonLdHtml } from './jsonld';

/**
 * Structured data, emitted safely.
 *
 * `JSON.stringify` is not enough on its own. An HTML parser closes a `<script>`
 * at the first literal `</script` in its body, whatever the surrounding JSON
 * thinks — so a title, a business name or a hand-written `structuredData` block
 * containing that sequence ends the script early and everything after it is
 * parsed as markup. The CSP would stop the injected script from running, but a
 * content-authoring path must not depend on the CSP being the only thing
 * between an editor and the page.
 *
 * Every page that emits JSON-LD uses this component, so the escaping is not a
 * thing a new page has to remember.
 */
export function JsonLd({ id, data, nonce }: { id: string; data: unknown; nonce?: string }) {
  const html = jsonLdHtml(data);
  if (!html) return null;
  return (
    <script
      id={id}
      type="application/ld+json"
      nonce={nonce}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
