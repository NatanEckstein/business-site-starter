'use client';

import { isCspNonce, styleElementText } from './style';

/**
 * A `<style>` element the Content-Security-Policy accepts.
 *
 * The policy a browser enforces is the one that came with the document, and
 * it names that response's nonce. A server render knows it (`x-nonce`). A
 * render that arrives later does not: after a client-side navigation or a
 * `router.refresh()` the payload comes from a newer request with a newer
 * nonce, and a style element carrying that one is refused — silently, on a
 * page that looked fine when it first loaded.
 *
 * So in the browser the nonce is taken from the document itself, from an
 * element the server rendered with it, and the prop is only used where there
 * is no document yet. React compares the element's `nonce` property during
 * hydration, which is this same value, so the first render agrees with the
 * server's.
 */
let documentNonceCache: string | undefined;

function documentNonce(): string | undefined {
  if (!documentNonceCache) {
    // Next renders its own scripts with the request nonce, and sanitised
    // content can contain neither a script nor a style element. The browser
    // hides the attribute's value once the policy applies; the property keeps it.
    const element = document.querySelector<HTMLScriptElement | HTMLStyleElement>('script[nonce], style[nonce]');
    if (isCspNonce(element?.nonce)) documentNonceCache = element.nonce;
  }
  return documentNonceCache;
}

export function NoncedStyle({ css, nonce }: { css: string; nonce?: string }) {
  if (!css) return null;
  const value = typeof document === 'undefined' ? nonce : (documentNonce() ?? nonce);
  return (
    <style
      nonce={isCspNonce(value) ? value : undefined}
      dangerouslySetInnerHTML={{ __html: styleElementText(css) }}
    />
  );
}
