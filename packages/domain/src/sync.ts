/**
 * The offline queue's wire protocol: what the device sends to `/api/sync` and
 * `/api/attachments`, and what it reads back.
 *
 * Both sides import it — the route handlers and services that answer, the
 * device's queue (`@mtm/domain/offline`) that decides what to keep — so a status or a
 * header renamed on one side is a compile error on the other, instead of an
 * entry the device keeps retrying for ever because it no longer recognises the
 * answer.
 *
 * That includes the shape of every refusal — its code, its arguments, and the
 * keys the device branches on — which `errors.ts` builds its errors from.
 * Nothing else lives here, and nothing here is imported from the validation
 * schemas.
 * The device reads this module on every page a manager opens; the schemas
 * build all of Zod when they load, and are fetched only when something is
 * about to be kept.
 */

/** Most operations one reconnection may send in a single request. */
export const SYNC_BATCH_LIMIT = 200;

/**
 * The account a queued request is sent on behalf of.
 *
 * A session cookie is shared by every tab. Signing out in one and in as someone
 * else leaves another tab still sending the first account's queue — under the
 * second one's session, and therefore under their name. The device says whose
 * items these are; the server refuses when the session belongs to anyone else.
 * A client's claim, not a credential: it protects against the wrong session,
 * not against a hostile client.
 */
export const QUEUE_OWNER_HEADER = "x-queue-owner";

/**
 * The refusal's catalogue key when the session is another account's — which is
 * also how the device recognises it and keeps the items for their owner.
 */
export const OTHER_ACCOUNT_KEY = "sync.otherAccount";

/**
 * A mutation id the server already holds with other figures (`mutationReused`).
 * The device keeps the entry and says so, since sending it again changes nothing.
 */
export const MUTATION_REUSED_KEY = "sync.mutationReused";

/**
 * A photograph's upload that can no longer be confirmed — its ticket expired or
 * was used, or the bytes never arrived. The photograph is fine: the device asks
 * for a fresh ticket and uploads again.
 */
export const UPLOAD_INCOMPLETE_KEY = "attachment.uploadIncomplete";

/** An object key this application never minted; the device restarts the upload too. */
export const UPLOAD_KEY_UNRECOGNISED_KEY = "attachment.unrecognisedKey";

/** The object store did not answer; the device keeps the photograph and tries later. */
export const STORAGE_UNREACHABLE_KEY = "attachment.storageUnreachable";

/** Arguments a catalogue sentence is completed with, by name. */
export type MessageParams = Readonly<Record<string, string | number>>;

/**
 * What kind of no a refusal is: the stable code the device acts on — keep and
 * retry, wait for a session, or stop sending.
 */
export type ErrorCode =
  "NON_AUTHENTICATED" | "NOT_AUTHORISED" | "NOT_FOUND" | "INVALID_INPUT" | "CONFLICT" | "INTERNAL";

/**
 * What became of one operation of a batch.
 *
 * - `applied`: recorded.
 * - `duplicate`: recorded before, under the same mutation id; the device can
 *   forget it just the same.
 * - `rejected`: the server will not accept it as it stands; sending the same
 *   data again is pointless until something changes.
 * - `failed`: something unexpected went wrong on the server, not with the
 *   data; the device keeps it and tries again after a pause.
 * - `skipped`: not tried, because the server gave up on the batch before
 *   reaching it; the device keeps it as it was.
 */
export type SyncOperationStatus = "applied" | "duplicate" | "rejected" | "failed" | "skipped";

/** The answer to one operation, naming it by its mutation id. */
export interface SyncResult {
  readonly clientMutationId: string;
  readonly status: SyncOperationStatus;
  /** Why, for `rejected`. */
  readonly messageKey?: string;
  readonly params?: MessageParams;
}

/**
 * `/api/sync`'s answer to a batch it accepted as a batch, one result per
 * operation it could name. An operation whose id cannot be read gets none; the
 * device keeps whatever it sent and did not hear about.
 */
export interface SyncResponseBody {
  readonly results: readonly SyncResult[];
}

/**
 * Every refusal a route handler answers with, whatever the route.
 *
 * The device tells the application's own refusal from a proxy's or a portal's
 * by this shape: a 4xx without it says nothing about the entry.
 */
export interface ApiErrorBody {
  readonly code: ErrorCode;
  readonly messageKey: string;
  readonly params?: MessageParams;
}
