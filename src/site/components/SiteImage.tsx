import { Image } from '@core/media/Image';
import { getPublicMedia } from '@core/media/service';

/**
 * Renders an image chosen in the admin.
 *
 * Content stores a media id, not a URL, so alt text and dimensions stay
 * editable in one place and a replaced file updates everywhere at once.
 * A missing or deleted image renders nothing rather than a broken frame.
 *
 * The alt text comes from the media library: the owner's description, or empty
 * for an image they marked decorative. That is the image's default. A place
 * that is decoration by design — a thumbnail beside the title it illustrates,
 * a background — passes `decorative`, so the same image can mean something on
 * its own page and nothing in a list (`@core/media/alt`).
 *
 * Drawn by `@core/media/Image` rather than `next/image` directly: the latter
 * positions a `fill` image with an inline style, which the CSP refuses.
 */

export interface SiteImageProps {
  mediaId?: string | null;
  /** Overrides the alt text stored with the media item. */
  alt?: string;
  /** Decoration in this place, whatever the library says: rendered with `alt=""`. */
  decorative?: boolean;
  className?: string;
  sizes?: string;
  priority?: boolean;
  /** Fill its container instead of using the intrinsic size. */
  fill?: boolean;
  width?: number;
  height?: number;
}

export async function SiteImage({ mediaId, alt, decorative, className, sizes, priority, fill, width, height }: SiteImageProps) {
  if (!mediaId) return null;
  const media = (await getPublicMedia([mediaId])).get(mediaId);
  if (!media) return null;

  const resolvedAlt = decorative ? '' : (alt ?? media.alt ?? '');
  const common = {
    src: media.url,
    sizes: sizes ?? '(max-width: 768px) 100vw, 800px',
    priority,
    // An image with no alt text is decorative as far as assistive tech is
    // concerned — by the owner's choice, or this place's.
    ...(resolvedAlt === '' ? { 'aria-hidden': true as const } : {}),
  };

  if (fill) return <Image {...common} alt={resolvedAlt} fill className={['object-cover', className].filter(Boolean).join(' ')} />;
  return (
    <Image
      {...common}
      alt={resolvedAlt}
      className={className}
      width={width ?? media.width ?? 1200}
      height={height ?? media.height ?? 800}
    />
  );
}

/** Resolve a media id to a plain URL, for metadata and JSON-LD. */
export async function mediaUrl(mediaId?: string | null): Promise<string | null> {
  if (!mediaId) return null;
  return (await getPublicMedia([mediaId])).get(mediaId)?.url ?? null;
}
