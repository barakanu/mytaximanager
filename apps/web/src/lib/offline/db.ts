import Dexie, { type EntityTable } from "dexie";
import type { MessageParams } from "@mtm/domain/sync";
import type { QueuedOperationDraft } from "@mtm/domain/validation";

/**
 * The on-device queue.
 *
 * Entries survive a reload, a crash and a flat battery, because the manager
 * records takings outdoors on an unreliable connection and must never wonder
 * whether what he typed still exists.
 *
 * Nothing here caches server truth: the queue holds only what has not been
 * accepted yet. Once accepted, the row is deleted and the server is the single
 * source of truth again.
 */

export interface PendingMutation {
  /** Also the operation's `clientMutationId`, which is what makes replay safe. */
  id: string;
  kind: QueuedOperationDraft["kind"];
  payload: QueuedOperationDraft["payload"];
  /** The account that queued it; see `owner.ts`. */
  ownerId?: string | undefined;
  queuedAt: number;
  attempts: number;
  /** Earliest moment a retry may fire again, after an answer that settled nothing. */
  nextRetryAt?: number | undefined;
  /**
   * Set while the entry can still be undone: nothing sends it before this
   * moment, so taking it back cannot race a request already on its way. Cleared
   * when the undo window closes; a tab that died holding it leaves a moment in
   * the past, and the next drain sends it as usual. See `hold` in `queue.ts`.
   */
  holdUntil?: number | undefined;
  /** Set when the server refused the operation; it is not sent again until retried. */
  rejectedReasonKey?: string;
  /** The arguments the refusal's message needs. */
  rejectedParams?: MessageParams | undefined;
  /**
   * How many answers from the application named other entries and not this
   * one. Past a few, the device stops sending it (`sync.unanswered`).
   */
  unansweredSends?: number;
}

/**
 * How far one photograph's upload has got: the ticket it was issued, and
 * whether storage has taken the bytes.
 *
 * Kept on the row so a reload resumes where the last attempt stopped — a PUT
 * that landed is not sent again, and a confirmation is replayed on the key it
 * was first sent for.
 */
export interface PendingUploadProgress {
  /** The object key the ticket authorised; what the confirmation names. */
  key: string;
  /** The signed URL the bytes go to. */
  url: string;
  /** When the URL lapses, by this device's clock at the moment it was issued. */
  expiresAt: number;
  /** True once storage answered the PUT with a success. */
  stored: boolean;
}

/**
 * A photograph on the device, until the server names it back as attached.
 *
 * The file itself is held, not a reference to it: a photograph taken in a
 * garage with no signal has to survive until the connection returns, and the
 * device's own gallery is not somewhere this application can rely on. It is
 * written here before anything is sent, so a phone locked or an app killed
 * during a slow upload loses nothing.
 */
export interface PendingAttachment {
  /** Also the confirmation's `clientMutationId`, which is what makes replay safe. */
  id: string;
  blob: Blob;
  contentType: string;
  fileName: string | null;
  /** Which record it documents; exactly one field is set. */
  subject: Record<string, string>;
  /**
   * Which day it was captured on; the ticket is filed under it. Read back off
   * the device it is a string again, until the server's schema (or
   * `businessDayOrNull`, to show it) has made it a day.
   */
  day: string;
  /** The account that queued it; see `owner.ts`. */
  ownerId?: string | undefined;
  queuedAt: number;
  attempts: number;
  nextRetryAt?: number | undefined;
  rejectedReasonKey?: string;
  rejectedParams?: MessageParams | undefined;
  /** The blob's size, readable without the blob; absent on rows from before it was kept. */
  sizeBytes?: number;
  /** How far the current upload has got; absent until a ticket is issued. */
  upload?: PendingUploadProgress | undefined;
  /**
   * Keys a confirmation was sent for and later given up on, newest last.
   *
   * A confirmation the device stopped waiting for can still be recorded after
   * the device has moved on to a fresh ticket; the server then refuses the new
   * key as a reused mutation id. Confirming an earlier key again is how the
   * device hears that the photograph is already attached.
   */
  spentKeys?: string[];
}

const database = new Dexie("mytaximanager") as Dexie & {
  pending: EntityTable<PendingMutation, "id">;
  pendingAttachments: EntityTable<PendingAttachment, "id">;
};

// Indexed on queuedAt so each queue drains in the order it was filled.
database.version(1).stores({ pending: "id, kind, queuedAt" });
database.version(2).stores({
  pending: "id, kind, queuedAt",
  pendingAttachments: "id, queuedAt",
});
// Version 3 changes nothing: the fields added since version 2 (nextRetryAt,
// holdUntil, ownerId, the refusal's parameters, unansweredSends, a photograph's
// upload progress) are optional, and Dexie keeps properties it has no index
// for. It stays because every release since 0.1.0 declared it, so the phones in
// use hold their database at version 3: taken out, the next schema change would
// be declared as version 3 again, and a phone already there would never run it.
// The next change is version 4.
database.version(3).stores({
  pending: "id, kind, queuedAt",
  pendingAttachments: "id, queuedAt",
});

export { database };

/** The device's database, as `open-database.ts` hands it over. */
export type DeviceDatabase = typeof database;
