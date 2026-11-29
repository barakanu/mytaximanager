/**
 * Where the object store is, and whether there is one at all.
 *
 * Read from the environment on each call rather than captured at import time,
 * so `isStorageConfigured` answers for the environment as it is now. The S3
 * clients built from these settings are another matter: `objects.ts` builds
 * them on the first call and keeps them, and a test that points storage
 * somewhere else discards them with `resetStorageClient` (the fake store in
 * `@mtm/platform/storage/testing` does). Nothing here opens a connection: the answer is
 * a plain value, or `null` when the operation runs without attachments.
 */

export interface StorageSettings {
  /** Reached by the application itself: HeadBucket, and each object's head, copy, read and delete. */
  readonly endpoint: string;
  /**
   * Host the phone talks to. Signed URLs are issued against this address,
   * because SigV4 includes the host; rewriting it afterwards would break them.
   *
   * On a developer machine this is `http://127.0.0.1:9010`. In production it is
   * the public URL of the RustFS S3 API. When unset, `endpoint` is used for both.
   */
  readonly publicEndpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /**
   * Puts the bucket in the path rather than the host name.
   *
   * Required by RustFS and most self-hosted stores, which are reached by
   * address and cannot answer to `bucket.host`.
   */
  readonly forcePathStyle: boolean;
}

/**
 * Thrown by any call that needs a store when none is configured. A server
 * fault, not a refusal: the application checks `isStorageConfigured` first and
 * answers `attachment.storageUnavailable` itself.
 */
export class StorageNotConfiguredError extends Error {
  constructor() {
    super("Object storage is not configured; see STORAGE_* in .env.example");
    this.name = "StorageNotConfiguredError";
  }
}

export function settingsFromEnvironment(): StorageSettings | null {
  const endpoint = process.env.STORAGE_ENDPOINT;
  const bucket = process.env.STORAGE_BUCKET;
  const accessKeyId = process.env.STORAGE_ACCESS_KEY;
  const secretAccessKey = process.env.STORAGE_SECRET_KEY;

  // Storage is optional: without it the application runs and simply does not
  // offer attachments, rather than failing to start.
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;

  const publicEndpoint = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "") || endpoint;

  return {
    endpoint,
    publicEndpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    region: process.env.STORAGE_REGION ?? "us-east-1",
    forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== "false",
  };
}

export function isStorageConfigured(): boolean {
  return settingsFromEnvironment() !== null;
}

/**
 * The origin upload and download links are signed for: the public URL when
 * there is one, the endpoint when there is not. Null without a store, or with
 * an address that is not a URL. The page's content security policy has to let
 * the browser reach exactly this, and reads it here rather than repeating the
 * fallback.
 */
export function storagePublicOrigin(): string | null {
  const settings = settingsFromEnvironment();
  if (!settings) return null;
  try {
    const url = new URL(settings.publicEndpoint);
    // `storage:9000` parses too, as a scheme with no origin at all.
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}
