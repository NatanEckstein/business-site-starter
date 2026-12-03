/** Types for `image-hosts.mjs`, which must stay plain JavaScript — see that file. */
export interface RemoteImagePattern {
  protocol: string;
  hostname: string;
  port?: string;
  pathname: string;
}

/**
 * The remote origins the Next image optimiser may fetch from, derived from
 * `S3_PUBLIC_BASE_URL`. Empty when no public bucket is configured, or when the
 * configured value is not a URL.
 */
export function allowedImageHosts(publicBaseUrl: string | undefined): RemoteImagePattern[];
