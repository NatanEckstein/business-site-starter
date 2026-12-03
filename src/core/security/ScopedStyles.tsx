import { headers } from 'next/headers';
import { NoncedStyle } from './NoncedStyle';
import { scopedCss, type ScopedStyle } from './style';

/**
 * The rules behind `scopedStyle()` classes, in a `<style>` element the CSP
 * accepts. A server component: render it beside the elements it styles —
 * before them, so the rule is in place when they paint.
 *
 *   const bar = scopedStyle({ height: `${percent}%` });
 *   <ScopedStyles styles={[bar]} />
 *   <div className={bar.className} />
 */
export async function ScopedStyles({ styles }: { styles: ReadonlyArray<ScopedStyle | null | undefined | false> }) {
  const css = scopedCss(styles);
  if (!css) return null;
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return <NoncedStyle css={css} nonce={nonce} />;
}
