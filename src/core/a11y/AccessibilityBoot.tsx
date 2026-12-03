import { isCspNonce } from '@core/security/style';
import { A11Y_BOOT_SCRIPT } from './preferences';

/**
 * Applies the visitor's stored accessibility preferences before the first
 * paint. Render it as the first element of the site's `<body>`: a script there
 * runs before anything below it is laid out, so enlarged text or high contrast
 * is in place from the first frame instead of flashing in after hydration.
 *
 * It is the one inline script the site runs. It carries the request's CSP
 * nonce, needs no `'unsafe-inline'` and no `eval`, and its text is a constant
 * (`A11Y_BOOT_SCRIPT`).
 */
export function AccessibilityBoot({ nonce }: { nonce?: string }) {
  return (
    <script
      data-a11y-boot=""
      nonce={isCspNonce(nonce) ? nonce : undefined}
      dangerouslySetInnerHTML={{ __html: A11Y_BOOT_SCRIPT }}
    />
  );
}
