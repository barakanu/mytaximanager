import type { BusinessDay } from "@mtm/domain";
import { STORAGE_UNREACHABLE_KEY, UPLOAD_INCOMPLETE_KEY } from "@mtm/domain/sync";
import {
  type AcceptedContentType,
  carriesImageMetadata,
  withoutImageMetadata,
} from "@mtm/domain/attachments";
import { conflict, errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import {
  buildObjectKey,
  copyObject,
  isPreconditionFailed,
  putObject,
  readObject,
} from "@mtm/platform/storage";

/**
 * The copy an attachment points at, taken out of the uploader's reach
 * (`confirmUpload`, step two).
 */

/** What the store holds under the upload key, judged against what the ticket allowed. */
export interface Inspected {
  readonly contentType: AcceptedContentType;
  readonly sizeBytes: number;
  readonly etag: string | null;
}

/**
 * Step two: a copy under a fresh key, only if the upload is still the version
 * inspected. The upload URL stays valid for a quarter of an hour, and an
 * attachment pointing at that key could have its bytes replaced after the
 * inspection; the copy's key was never in anybody's URL.
 *
 * A photograph's copy is written by the application, from the version read,
 * without its metadata (`withoutImageMetadata`): the phone's own re-encoding
 * drops it too, but a photograph smaller than its re-encoding and a HEIC are
 * sent as taken, and the server does not take the device's word. Bytes that
 * cannot be walked as their type are answered `null`, and nothing is written:
 * the caller refuses them as it would by their signature. A document is copied
 * in the store.
 */
export async function secureCopy(
  objectKey: string,
  stored: Inspected,
  day: BusinessDay,
  fleetId: string,
): Promise<{ key: string; sizeBytes: number } | null> {
  const recordedKey = buildObjectKey(stored.contentType, day, fleetId);
  const photograph = carriesImageMetadata(stored.contentType);
  let kept: Uint8Array | null = null;
  try {
    if (photograph) {
      kept = withoutImageMetadata(
        stored.contentType,
        await readObject(objectKey, { ifMatch: stored.etag }),
      );
      if (kept) await putObject(recordedKey, kept, stored.contentType);
    } else {
      await copyObject(objectKey, recordedKey, {
        contentType: stored.contentType,
        ifMatch: stored.etag,
      });
    }
  } catch (error) {
    // Replaced since it was inspected: nothing was copied, and the ticket stays
    // for a confirmation of whatever is there now.
    if (isPreconditionFailed(error)) {
      throw conflict(UPLOAD_INCOMPLETE_KEY, "The upload changed while it was confirmed");
    }
    // Below the 412, deliberately: a replaced upload is a case this code
    // expects and answers, and logging it as a storage failure would teach
    // whoever reads these lines to ignore them. A copy that fails after the
    // inspection succeeded is a different diagnosis from an inspection that
    // failed — permission to write, an object lock, a full bucket.
    log("error", "attachment.copy.failed", { key: recordedKey, error: errorName(error) });
    throw conflict(STORAGE_UNREACHABLE_KEY, "Object storage did not copy the upload");
  }
  if (!photograph) return { key: recordedKey, sizeBytes: stored.sizeBytes };
  return kept ? { key: recordedKey, sizeBytes: kept.length } : null;
}
