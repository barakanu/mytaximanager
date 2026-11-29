/**
 * The calls that reach the store.
 *
 * The only module that holds the cached clients (built via `s3-client.ts`).
 * They stay here with `resetStorageClient`, because a suite that reconfigures
 * storage between tests must discard both in one call — a cache left behind
 * elsewhere would hand a later test a client pointing at the wrong store.
 *
 * Object CRUD and a HeadBucket, nothing more. The bucket is provisioning: the
 * operator creates it once, with the store's own tools, before the first
 * upload (the backup drill does it with `rclone mkdir`). The application used
 * to create it on the first upload, which was the one call beyond object CRUD
 * it made with the store's root key; a missing bucket now shows as
 * `storage: false` in `/api/health` instead.
 */

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  type GetObjectCommandOutput,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { type AcceptedContentType, downloadDisposition } from "@mtm/domain/attachments";
import type { BusinessDay } from "@mtm/domain/business-day";
import { buildObjectKey, isMintedObjectKey } from "./object-key";
import { createS3Client } from "./s3-client";
import {
  StorageNotConfiguredError,
  isStorageConfigured,
  settingsFromEnvironment,
} from "./settings";

/** How long a signed link stays usable. Long enough to upload on a weak connection. */
const UPLOAD_URL_TTL_SECONDS = 15 * 60;
/** Short, because a download link may end up in a browser history or a chat. */
const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;

let opsClient: S3Client | undefined;
let signingClient: S3Client | undefined;

function clients(): { ops: S3Client; signing: S3Client; bucket: string } {
  const settings = settingsFromEnvironment();
  if (!settings) throw new StorageNotConfiguredError();

  opsClient ??= createS3Client(settings.endpoint, settings);
  signingClient ??=
    settings.publicEndpoint === settings.endpoint
      ? opsClient
      : createS3Client(settings.publicEndpoint, settings);

  return { ops: opsClient, signing: signingClient, bucket: settings.bucket };
}

/**
 * Discards the cached clients. For tests that change the configuration: the
 * settings are read on every call, but the clients are built from the first
 * ones and kept.
 */
export function resetStorageClient(): void {
  opsClient = undefined;
  signingClient = undefined;
}

function s3HttpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
}

function s3ErrorName(error: unknown): string {
  if (typeof error !== "object" || error === null) return "";
  const name = (error as { name?: unknown }).name;
  return typeof name === "string" ? name : "";
}

/** The store answered; the bucket or object is simply not there. */
export function isS3NotFound(error: unknown): boolean {
  const status = s3HttpStatus(error);
  if (status === 404) return true;
  const name = s3ErrorName(error);
  return (
    name === "NotFound" ||
    name === "NoSuchBucket" ||
    name === "NoSuchKey" ||
    name === "NotFoundException"
  );
}

/** The store refused a conditional request because the object changed. */
export function isPreconditionFailed(error: unknown): boolean {
  return s3HttpStatus(error) === 412 || s3ErrorName(error) === "PreconditionFailed";
}

/** Bucket the running process writes to. Recorded on each attachment row. */
export function configuredBucket(): string {
  return clients().bucket;
}

export interface UploadTicket {
  readonly key: string;
  readonly url: string;
  readonly expiresInSeconds: number;
}

/**
 * Headers the upload signature covers, beyond the host and the size.
 *
 * The S3 presigner leaves `content-type` out of a signature unless told
 * otherwise, and a PUT URL that does not cover it accepts whatever type the
 * sender names. A ticket issued for a JPEG could then be spent, within its
 * quarter of an hour, on an HTML page of the same length — stored as
 * `text/html` and served back as one from the files host.
 */
const UPLOAD_SIGNED_HEADERS = new Set(["content-type"]);

/**
 * A short-lived URL the browser can PUT the file to, directly.
 *
 * The type and size are the caller's to have judged (`judgeAttachment` in
 * `@mtm/domain/attachments`); this signs exactly them.
 */
export async function createUploadTicket(input: {
  contentType: AcceptedContentType;
  sizeBytes: number;
  day: BusinessDay;
  fleetId: string;
}): Promise<UploadTicket> {
  const { signing, bucket } = clients();
  const key = buildObjectKey(input.contentType, input.day, input.fleetId);

  const url = await getSignedUrl(
    signing,
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      // Both signed into the URL: the browser can neither send more than was
      // authorised nor call it something else.
      ContentType: input.contentType,
      ContentLength: input.sizeBytes,
    }),
    { expiresIn: UPLOAD_URL_TTL_SECONDS, signableHeaders: UPLOAD_SIGNED_HEADERS },
  );

  return { key, url, expiresInSeconds: UPLOAD_URL_TTL_SECONDS };
}

/**
 * A short-lived URL for reading one object back, as the type it was accepted as.
 *
 * Only for a key this application minted. The file name in the disposition
 * header is the key's last segment, so any other string would let a caller
 * shape that header — and a signature is a promise the store keeps for
 * whoever holds the link, so it is refused before anything is signed.
 */
export async function createDownloadUrl(key: string, contentType: string): Promise<string> {
  if (!isMintedObjectKey(key)) {
    throw new RangeError("Refusing to sign a download for a key this application did not mint");
  }
  const { signing, bucket } = clients();
  const fileName = key.slice(key.lastIndexOf("/") + 1);
  return getSignedUrl(
    signing,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentType: contentType,
      ResponseContentDisposition: `${downloadDisposition(contentType)}; filename="${fileName}"`,
      ResponseCacheControl: "private, no-store",
    }),
    { expiresIn: DOWNLOAD_URL_TTL_SECONDS },
  );
}

interface StoredObject {
  readonly sizeBytes: number;
  readonly contentType: string;
  /** Names this version of the object; a copy made "if it still matches" uses it. */
  readonly etag: string | null;
}

/**
 * Confirms an object really arrived, and how big it actually is.
 *
 * Called before the attachment is recorded: the size the browser announced is a
 * claim, and a row pointing at an object that was never uploaded would be a
 * broken promise in the ledger.
 */
export async function inspectObject(key: string): Promise<StoredObject | null> {
  const { ops, bucket } = clients();
  try {
    const head = await ops.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return {
      sizeBytes: head.ContentLength ?? 0,
      contentType: head.ContentType ?? "application/octet-stream",
      etag: head.ETag ?? null,
    };
  } catch (error) {
    if (isS3NotFound(error)) return null;
    throw error;
  }
}

/**
 * Copies an object to a new key, as the given type.
 *
 * Used to take an upload out of the uploader's reach: the signed PUT URL names
 * one key and stays valid for a quarter of an hour, so the object an attachment
 * points at is a copy under a key nobody was ever given a URL for. With
 * `ifMatch`, the store copies only the version that was inspected; a version
 * swapped in since fails with 412 (`isPreconditionFailed`).
 */
export async function copyObject(
  sourceKey: string,
  targetKey: string,
  options: { contentType: string; ifMatch?: string | null | undefined },
): Promise<void> {
  const { ops, bucket } = clients();
  await ops.send(
    new CopyObjectCommand({
      Bucket: bucket,
      Key: targetKey,
      CopySource: `${bucket}/${sourceKey.split("/").map(encodeURIComponent).join("/")}`,
      MetadataDirective: "REPLACE",
      ContentType: options.contentType,
      ...(options.ifMatch ? { CopySourceIfMatch: options.ifMatch } : {}),
    }),
  );
}

/** What a GET answered, as bytes: none when the store sent no body. */
async function bodyOf(object: GetObjectCommandOutput): Promise<Uint8Array> {
  return object.Body ? object.Body.transformToByteArray() : new Uint8Array();
}

/**
 * The whole of an object, only if it is still the version named.
 *
 * Read to take a photograph's metadata out before the copy an attachment
 * points at is written (`putObject`): with `ifMatch`, a version swapped in
 * since it was inspected is refused 412 (`isPreconditionFailed`), as a copy
 * of it would be. Held in memory, so for what the attachment policy lets in:
 * fifteen megabytes at most.
 */
export async function readObject(
  key: string,
  options: { ifMatch?: string | null | undefined } = {},
): Promise<Uint8Array> {
  const { ops, bucket } = clients();
  const object = await ops.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ...(options.ifMatch ? { IfMatch: options.ifMatch } : {}),
    }),
  );
  return bodyOf(object);
}

/** Writes an object under a key, as the given type: a copy the application made itself. */
export async function putObject(
  key: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<void> {
  const { ops, bucket } = clients();
  await ops.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: bytes,
      ContentType: contentType,
      ContentLength: bytes.length,
    }),
  );
}

/** The first `length` bytes of an object — enough to recognise what it is. */
export async function readObjectStart(key: string, length: number): Promise<Uint8Array> {
  const { ops, bucket } = clients();
  const object = await ops.send(
    new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${Math.max(0, length - 1)}` }),
  );
  const bytes = await bodyOf(object);
  return bytes.subarray(0, length);
}

/**
 * Whether the configured store answers HeadBucket for the configured bucket.
 *
 * A missing bucket is as good as no store: every upload would be refused. So
 * is a store that cannot be reached, or refuses the credentials.
 */
export async function storageIsReachable(): Promise<boolean> {
  if (!isStorageConfigured()) return true;
  try {
    const { ops, bucket } = clients();
    await ops.send(new HeadBucketCommand({ Bucket: bucket }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes an object.
 *
 * Used when an attachment row is deleted, and to sweep objects whose upload was
 * never confirmed. The ledger itself is append-only; a photograph is not part
 * of it and may be withdrawn.
 *
 * One request. The client retries a transient failure once (`maxAttempts`),
 * and a caller that still cannot delete records the intent durably
 * (`pending_object_deletions` in the services), whose drain owns the backoff
 * — minutes, then hours. A third loop here only held the hourly drain for
 * minutes on a store that was down. Throws, and deliberately offers no
 * best-effort variant: an intent logged and forgotten is an orphan.
 *
 * A 404 is not taken as "already gone": S3 answers 204 for a missing key, so a
 * 404 means a missing bucket or a misrouted request, and treating either as
 * success would forget an object that may still be there.
 */
export async function deleteObject(key: string, options: { bucket?: string } = {}): Promise<void> {
  const { ops, bucket: configured } = clients();
  await ops.send(new DeleteObjectCommand({ Bucket: options.bucket ?? configured, Key: key }));
}
