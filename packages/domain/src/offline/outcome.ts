/**
 * What the server's answer means for an operation on the device.
 *
 * Separated from the sending because this is the part with a decision in it,
 * and the decision is the one that can lose a day's takings: keep the entry and
 * try again, or stop sending it because the server will not accept it. Getting
 * it wrong in the safe direction costs a retry; wrong in the other, a figure the
 * manager believes he recorded and nobody has.
 *
 * The rule throughout: only this application's own answer, naming the entry,
 * settles anything. Everything else — a portal, a proxy, a gateway, a body that
 * will not parse — keeps the entry where it is.
 */

import {
  type ApiErrorBody,
  MUTATION_REUSED_KEY,
  type MessageParams,
  OTHER_ACCOUNT_KEY,
  STORAGE_UNREACHABLE_KEY,
  type SyncOperationStatus,
  type SyncResult,
  UPLOAD_INCOMPLETE_KEY,
  UPLOAD_KEY_UNRECOGNISED_KEY,
} from "@mtm/domain/sync";

export type SubmitOutcome =
  | { status: "accepted" }
  | { status: "queued" }
  /**
   * The form stopped waiting — unmounted, or a newer send took over — before
   * the outcome was painted. Not a refusal and not a save: callers must not
   * clear what was typed. Never produced by the server or the queue itself.
   */
  | { status: "cancelled" }
  | {
      status: "rejected";
      messageKey: string;
      params?: MessageParams;
      /**
       * The refusal per payload field, when the refusal was decided on the
       * device by the shared schemas (`refusalOf` in `queue.ts`). The server
       * names no field: its refusals are about the books — a motorcycle not
       * in service, a day already recorded — not about one input.
       */
      fieldErrors?: Record<string, string>;
    };

/** What the queue and the server can answer — never a form-side cancel. */
export type DeliveryOutcome = Exclude<SubmitOutcome, { status: "cancelled" }>;

/**
 * One result as it arrives: the protocol's shape (`@mtm/domain/sync`), with
 * nothing in it relied upon to be there. A status is compared with the union's
 * own members, so a status renamed on the server is a compile error here; one
 * this release has never heard of at run time matches none of them, and is not
 * a verdict.
 */
export type ReceivedResult = Partial<SyncResult>;

/**
 * A body as it arrives from whatever answered: `/api/sync`'s results, the
 * application's refusal, or neither — a portal's page, a proxy's error.
 */
export interface ReceivedBody extends Partial<ApiErrorBody> {
  readonly results?: readonly ReceivedResult[];
}

/** The statuses that mean the server has the entry. */
function settles(status: SyncOperationStatus | undefined): boolean {
  return status === "applied" || status === "duplicate";
}

/**
 * A response's JSON body as an object, or an empty one.
 *
 * Whatever answered may not be this application: `null`, an array, a string or
 * HTML are all possible, and reading a property off any of them must not be what
 * throws an entry away.
 */
/** Enough of a fetch Response to read JSON; keeps the domain free of DOM libs. */
type JsonResponse = { json(): Promise<unknown> };

export async function readBody<T extends object>(response: JsonResponse): Promise<Partial<T>> {
  const value: unknown = await response.json().catch(() => null);
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Partial<T>)
    : {};
}

/**
 * Reads the answer to one operation sent on its own.
 *
 * An OK status proves nothing by itself: a captive portal, a hotel login page
 * or a proxy that follows a redirect all answer 200 with a body that has never
 * heard of this application. The only proof an entry was taken is the server
 * naming it back — so a success that does not carry this operation's mutation
 * id keeps the entry on the device, where a later drain will settle it. The
 * same goes for a refusal: a 4xx without the application's own error body came
 * from something in between, and says nothing about the entry.
 */
export function interpretSubmitResponse(
  status: number,
  body: ReceivedBody,
  clientMutationId: string,
): DeliveryOutcome {
  // 5xx means the server is having a bad moment, not that the data is wrong:
  // keep it and try again later.
  if (status >= 500) return { status: "queued" };

  if (status >= 200 && status < 300) {
    const result = body.results?.find((item) => item.clientMutationId === clientMutationId);
    if (!result) return { status: "queued" };
    // /api/sync answers 200 even when an individual operation is refused; the
    // detail lives in `results`. Treating any OK as accepted would hide a
    // rejection and leave the manager thinking the figure was recorded.
    if (result.status === "rejected") {
      return {
        status: "rejected",
        messageKey: result.messageKey ?? "errors.INVALID_INPUT",
        ...(result.params ? { params: result.params } : {}),
      };
    }
    if (settles(result.status)) return { status: "accepted" };
    // `failed`, `skipped`, or a status this release does not know: not a verdict.
    return { status: "queued" };
  }

  // A 401 is not a permanent refusal of the data: the session lapsed while the
  // device was away, and the entry has to survive signing back in. Nor is an
  // account that may not record, or a session that now belongs to someone else:
  // the entry waits until that changes.
  if (status === 408 || status === 429) return { status: "queued" };
  if (blockedBy(status, body)) return { status: "queued" };

  if (!isApplicationError(body)) return { status: "queued" };

  return {
    status: "rejected",
    messageKey: body.messageKey ?? "errors.INTERNAL",
    ...(body.params ? { params: body.params } : {}),
  };
}

/** Whether an error body is this application's, rather than a proxy's or a portal's. */
export function isApplicationError(body: { code?: unknown; messageKey?: unknown }): boolean {
  return typeof body.code === "string" || typeof body.messageKey === "string";
}

export interface FlushPlan {
  /** Accepted or already known: the device can forget these. */
  readonly settled: string[];
  /** Refused as they stand: kept, and shown, so they can be corrected. */
  readonly rejected: { id: string; messageKey: string; params?: MessageParams }[];
  /**
   * Named by the server, and not settled either way — it failed on them, or
   * answered with a status this release does not know: kept, and tried again
   * after a pause.
   */
  readonly retryLater: string[];
  /**
   * Not named at all by an answer that named others: kept, tried again after a
   * pause, and counted (`UNANSWERED_SENDS_LIMIT`), since a server that cannot
   * read an operation's id would otherwise be sent it for ever.
   */
  readonly unanswered: string[];
  /**
   * Not tried at all, because the server gave up on the batch before reaching
   * them. Kept exactly as they were: pushing their next attempt back along with
   * the entries that failed would keep them behind those entries for good.
   */
  readonly untried: string[];
}

/**
 * Sorts a batch's answers into what to forget, what to show, and what to send
 * again — later, or at the next drain.
 *
 * Only ids the device actually sent are acted on. An operation the server
 * reported as `failed`, answered with a status this release does not know, or
 * did not name at all is kept — every id sent lands in exactly one list.
 */
export function planFlush(sent: readonly string[], results: readonly ReceivedResult[]): FlushPlan {
  const answers = new Map<string, ReceivedResult>();
  const expected = new Set(sent);
  for (const result of results) {
    const id = result.clientMutationId;
    if (id && expected.has(id) && !answers.has(id)) answers.set(id, result);
  }

  const settled: string[] = [];
  const rejected: FlushPlan["rejected"] = [];
  const retryLater: string[] = [];
  const unanswered: string[] = [];
  const untried: string[] = [];

  for (const id of expected) {
    const result = answers.get(id);
    if (!result) {
      unanswered.push(id);
    } else if (result.status === "skipped") {
      untried.push(id);
    } else if (result.status === "rejected") {
      rejected.push({
        id,
        messageKey: result.messageKey ?? "errors.INVALID_INPUT",
        ...(result.params ? { params: result.params } : {}),
      });
    } else if (settles(result.status)) {
      settled.push(id);
    } else {
      retryLater.push(id);
    }
  }

  return { settled, rejected, retryLater, unanswered, untried };
}

/**
 * How many answers from the application may leave an operation unnamed before
 * the device stops sending it.
 *
 * The device names every operation by its `clientMutationId`, and the server
 * names each back; one it never names is one it cannot read, and no later send
 * will change that. Past this many, the operation is kept, marked refused with
 * `UNANSWERED_KEY`, so the manager can check the journal and retry or discard
 * it — instead of it riding every drain, unseen, at the longest backoff.
 * Counted only on answers that named other operations or came back with
 * results: an outage, a portal or a 5xx says nothing about the operation.
 */
export const UNANSWERED_SENDS_LIMIT = 5;

/** The refusal the device writes itself on an operation the server never named. */
export const UNANSWERED_KEY = "sync.unanswered";

/**
 * What a refused ticket or confirmation means for a photograph on the device.
 *
 * - `retry`: nothing about the photograph — a server, a gateway, a store that
 *   did not answer, a per-account cap, a body that is not this application's.
 *   Kept, with its upload progress, and tried again after a pause.
 * - `blocked`: nothing about the photograph either, but about the session;
 *   waiting changes nothing until someone signs in.
 * - `restart`: the upload key can no longer be confirmed (its ticket expired
 *   or was consumed, or the bytes never arrived). The photograph is fine; it
 *   needs a fresh ticket and a fresh upload.
 * - `reused`: the server already holds this mutation id with another key.
 * - `refused`: the application's own verdict on this photograph or its record.
 */
export type AttachmentVerdict =
  | { readonly kind: "retry" }
  | { readonly kind: "blocked"; readonly blocked: FlushBlock }
  | { readonly kind: "restart" }
  | { readonly kind: "reused" }
  | { readonly kind: "refused"; readonly messageKey: string; readonly params?: MessageParams };

/** Refusals about the upload's progress, not about the photograph. */
const RESTART_KEYS: ReadonlySet<string> = new Set([
  UPLOAD_INCOMPLETE_KEY,
  UPLOAD_KEY_UNRECOGNISED_KEY,
]);

/**
 * Reads a non-OK answer to a photograph's ticket or confirmation.
 *
 * A 403 is read as a refusal, unlike for entries: the only permission a
 * photograph meets is whether this account may document that record, which is
 * about the photograph, and a photograph that waited for it would wait for ever.
 */
export function interpretAttachmentFailure(
  status: number,
  body: { code?: unknown; messageKey?: unknown; params?: unknown },
): AttachmentVerdict {
  if (status >= 500 || status === 408 || status === 429) return { kind: "retry" };
  if (!isApplicationError(body)) return { kind: "retry" };

  const blocked = blockedBy(status, body);
  if (blocked && blocked !== "NOT_AUTHORISED") return { kind: "blocked", blocked };

  const messageKey = typeof body.messageKey === "string" ? body.messageKey : "errors.INTERNAL";
  if (messageKey === STORAGE_UNREACHABLE_KEY) return { kind: "retry" };
  if (RESTART_KEYS.has(messageKey)) return { kind: "restart" };
  if (messageKey === MUTATION_REUSED_KEY) return { kind: "reused" };

  const params =
    body.params !== null && typeof body.params === "object" && !Array.isArray(body.params)
      ? (body.params as MessageParams)
      : undefined;
  return { kind: "refused", messageKey, ...(params ? { params } : {}) };
}

/**
 * Why a drain could not send anything at all, when the answer is about the
 * session rather than the entries or the network.
 */
export type FlushBlock = "NON_AUTHENTICATED" | "NOT_AUTHORISED" | "OTHER_ACCOUNT";

export function blockedBy(
  status: number,
  body: { code?: unknown; messageKey?: unknown },
): FlushBlock | null {
  // A proxy's 403 says nothing about this account.
  if (!isApplicationError(body)) return null;
  if (status === 401) return "NON_AUTHENTICATED";
  if (status === 403) return "NOT_AUTHORISED";
  if (status === 409 && body.messageKey === OTHER_ACCOUNT_KEY) return "OTHER_ACCOUNT";
  return null;
}
