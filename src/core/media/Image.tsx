import { getImageProps, type ImageProps as NextImageProps } from 'next/image';
import { preload } from 'react-dom';

/**
 * `next/image`, without the inline style.
 *
 * `next/image` writes a `style` attribute on every image it renders —
 * `color:transparent` always, and with `fill` the absolute positioning that
 * makes the picture cover its container. The Content-Security-Policy refuses
 * style attributes (`@core/security/style`), so a `fill` image rendered by it
 * collapses to its intrinsic size. Here the same properties come from classes.
 * Everything else — the optimiser, `srcset` and `sizes`, lazy loading,
 * decoding, preloading — is Next's own, through `getImageProps`.
 *
 * A plain element with no state, so it renders from server and client
 * components alike. Not offered: blur placeholders, which Next paints through
 * an inline `background-image`.
 */
export type ImageProps = Omit<NextImageProps, 'style' | 'placeholder' | 'blurDataURL' | 'onLoadingComplete'>;

export function Image({ className, fill, ...rest }: ImageProps) {
  const { props } = getImageProps({ ...rest, fill });
  const { style: _style, className: _className, ...attributes } = props;

  if (rest.preload || rest.priority) {
    preload(attributes.src, {
      as: 'image',
      imageSrcSet: attributes.srcSet,
      imageSizes: attributes.sizes,
      crossOrigin: attributes.crossOrigin,
      referrerPolicy: attributes.referrerPolicy,
      fetchPriority: attributes.fetchPriority,
    });
  }

  const classes = [fill ? 'absolute inset-0 h-full w-full' : '', 'text-transparent', className]
    .filter(Boolean)
    .join(' ');
  // eslint-disable-next-line @next/next/no-img-element -- this is the image component the rule asks for.
  return <img {...attributes} alt={rest.alt} className={classes} />;
}
