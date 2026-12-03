import 'server-only';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { mkdir, writeFile, unlink, readFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '@core/env';
import { isInlineSafe, safeDownloadName } from './serving';

/**
 * Object storage.
 *
 *   • public bucket  — assets shown on the website, served from the CDN URL.
 *   • private bucket — everything else, reachable only through a short-lived
 *     signed URL. Without one, a private upload is refused rather than put
 *     in the public bucket.
 *
 * Uploads never touch the repository, and object keys are random rather than
 * derived from the uploaded filename.
 *
 * Without S3 credentials and outside production, public uploads fall back to
 * `.data/uploads` (git-ignored) served through `/api/media/file/*`, so the
 * media library is fully usable locally. Production always requires real object
 * storage — the fallback is unreachable there.
 */

export type StorageMode = 's3' | 'local' | 'none';

export function storageMode(): StorageMode {
  if (env.storageConfigured) return 's3';
  if (!env.isProd) return 'local';
  return 'none';
}

export function storageLabel(): string {
  switch (storageMode()) {
    case 's3': return 'אחסון ענן (S3/R2)';
    case 'local': return 'אחסון מקומי (סביבת פיתוח בלבד)';
    default: return 'לא מוגדר';
  }
}

let client: S3Client | null = null;
function s3(): S3Client {
  if (!client) {
    client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
    });
  }
  return client;
}

const LOCAL_ROOT = path.join(process.cwd(), '.data', 'uploads');

/**
 * Whether a private file has somewhere private to go. Locally it is a
 * directory served only through the admin-checked route; on object storage it
 * is `S3_PRIVATE_BUCKET`. The public bucket is never a stand-in: it is served
 * from its CDN domain with no check at all, so a "private" file written there
 * would be public to anyone holding — or guessing — its key.
 */
export function privateStorageAvailable(): boolean {
  const mode = storageMode();
  if (mode === 'local') return true;
  if (mode === 's3') return separatePrivateBucket() !== null;
  return false;
}

/**
 * The private bucket, when there is one that is not the public bucket under
 * another name. Naming the same bucket twice would put "private" files where
 * the CDN serves them to anyone (`env:check` reports it as an error).
 */
function separatePrivateBucket(): string | null {
  const bucket = env.S3_PRIVATE_BUCKET;
  return bucket && bucket !== env.S3_PUBLIC_BUCKET ? bucket : null;
}

export class PrivateStorageUnavailable extends Error {
  constructor() {
    super('A private file needs S3_PRIVATE_BUCKET, a bucket other than the public one; it is never written to the public bucket.');
    this.name = 'PrivateStorageUnavailable';
  }
}

/** Where a new object is written. */
function writeBucket(visibility: 'public' | 'private'): string {
  if (visibility === 'public') return env.S3_PUBLIC_BUCKET!;
  const bucket = separatePrivateBucket();
  if (!bucket) throw new PrivateStorageUnavailable();
  return bucket;
}

/**
 * Where an existing object is read from or deleted. A private key is still
 * looked for in the public bucket when no private one is configured: that is
 * where a private upload landed before such uploads were refused, and the
 * owner must still be able to open and delete it.
 */
function readBucket(visibility: 'public' | 'private'): string {
  return visibility === 'public' ? env.S3_PUBLIC_BUCKET! : (env.S3_PRIVATE_BUCKET ?? env.S3_PUBLIC_BUCKET!);
}

export interface StoredObject {
  key: string;
  url: string;
}

export async function putObject(
  key: string,
  body: Buffer,
  contentType: string,
  visibility: 'public' | 'private',
): Promise<StoredObject> {
  const mode = storageMode();
  if (mode === 'none') {
    throw new Error('אחסון קבצים אינו מוגדר. הגדר S3_ENDPOINT ומפתחות גישה לפני העלאה בפרודקשן.');
  }

  if (mode === 'local') {
    const filePath = path.join(LOCAL_ROOT, visibility, key);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, body);
    return { key, url: `/api/media/file/${visibility}/${key}` };
  }

  const bucket = writeBucket(visibility);
  await s3().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: visibility === 'public' ? 'public, max-age=31536000, immutable' : 'private, no-store',
      // A public bucket is served from its own CDN domain, which never reaches
      // the route that would otherwise decide this. The disposition is stored
      // with the object so an SVG or a PDF downloads there too instead of being
      // rendered as a document. `<img src>` ignores it, so images still work.
      ContentDisposition: isInlineSafe(contentType)
        ? 'inline'
        : `attachment; filename="${safeDownloadName(key, contentType)}"`,
    }),
  );
  const url = visibility === 'public' && env.S3_PUBLIC_BASE_URL
    ? `${env.S3_PUBLIC_BASE_URL.replace(/\/$/, '')}/${key}`
    : `/api/media/file/${visibility}/${key}`;
  return { key, url };
}

export async function deleteObject(key: string, visibility: 'public' | 'private'): Promise<void> {
  const mode = storageMode();
  if (mode === 'local') {
    await unlink(path.join(LOCAL_ROOT, visibility, key)).catch(() => undefined);
    return;
  }
  if (mode === 'none') return;
  await s3().send(new DeleteObjectCommand({ Bucket: readBucket(visibility), Key: key }));
}

/** Read an object back — used by the file route. */
export async function getObject(key: string, visibility: 'public' | 'private'): Promise<{ body: Buffer; contentType: string } | null> {
  const mode = storageMode();
  if (mode === 'local') {
    try {
      const body = await readFile(path.join(LOCAL_ROOT, visibility, key));
      return { body, contentType: contentTypeFromKey(key) };
    } catch {
      return null;
    }
  }
  if (mode === 'none') return null;
  try {
    const result = await s3().send(new GetObjectCommand({ Bucket: readBucket(visibility), Key: key }));
    const body = Buffer.from(await result.Body!.transformToByteArray());
    return { body, contentType: result.ContentType ?? contentTypeFromKey(key) };
  } catch {
    return null;
  }
}

/** Short-lived signed URL for a private object. */
export async function signedUrlFor(key: string, expiresInSeconds = 300): Promise<string | null> {
  if (storageMode() !== 's3') return null;
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: readBucket('private'), Key: key }), { expiresIn: expiresInSeconds });
}

export async function storageHealth(): Promise<{ ok: boolean; detail: string }> {
  const mode = storageMode();
  if (mode === 'none') return { ok: false, detail: 'לא הוגדר אחסון קבצים.' };
  if (mode === 'local') return { ok: true, detail: 'אחסון מקומי פעיל (לא מיועד לפרודקשן).' };
  try {
    await s3().send(new HeadBucketCommand({ Bucket: env.S3_PUBLIC_BUCKET! }));
    return { ok: true, detail: 'החיבור לאחסון תקין.' };
  } catch (error) {
    return { ok: false, detail: `החיבור לאחסון נכשל: ${(error as Error).message.slice(0, 120)}` };
  }
}

function contentTypeFromKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  return (
    {
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
      avif: 'image/avif', gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf',
      woff2: 'font/woff2', mp4: 'video/mp4',
    }[ext] ?? 'application/octet-stream'
  );
}
