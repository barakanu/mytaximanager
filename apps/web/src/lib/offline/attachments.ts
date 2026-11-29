import type { BusinessDay } from "@mtm/domain/business-day";
import { judgeAttachment } from "@mtm/domain/attachments";
import { MUTATION_REUSED_KEY, type MessageParams } from "@mtm/domain/sync";
import type { AttachmentConfirmRequest, AttachmentTicketRequest } from "@mtm/domain/validation";
import { isFlushDeferred } from "@mtm/domain/offline/backoff";
import {
  type AttachmentVerdict,
  type FlushBlock,
  interpretAttachmentFailure,
  readBody,
} from "@mtm/domain/offline/outcome";
import { ownedBy, ownerHeaders, queueOwner } from "@mtm/domain/offline/owner";
import type { PendingAttachment, PendingUploadProgress } from "./db";
import { type Delivery, type FlushSummary, KEPT, type Kept, deliveryQueue } from "./delivery";
import { openDatabase } from "./open-database";
import { FOREGROUND_WAIT_MS } from "./queue";

/**
 * Sending a photograph, with the network treated as optional.
 *
 * The photograph is written to the device before anything is sent, and leaves
 * it only when the server's confirmation names it back — exactly as an entry
 * does (`queue.ts`). A phone locked, or an installed app killed, during a slow
 * upload on a weak network loses nothing: the next drain picks it up again.
 *
 * The upload is three moves, and the device records how far each one got so a
 * reload resumes rather than starts over:
 *
 * 1. A ticket: permission, and a signed URL for one object key. Kept on the
 *    row. A ticket that has lapsed by the device's clock is not used; another
 *    is asked for.
 * 2. The bytes, straight to storage. A PUT on the same key simply overwrites,
 *    so a PUT that may or may not have landed is sent again while the ticket
 *    lasts. Once storage answers, the row says so, and the bytes are not sent
 *    again for that key.
 * 3. The confirmation, which the server answers with the attachment — for a
 *    replay too, on the same key and mutation id, whether or not the ticket
 *    has since expired. When the key can no longer be confirmed the device
 *    starts again from a new ticket, and remembers the old key in case a
 *    confirmation it stopped waiting for was recorded after all.
 *
 * Every request to the application names the account that captured the
 * photograph, and nothing is sent while another account holds this tab. The
 * waiting, the lock, the backoff and the announcements are `delivery.ts`'s,
 * shared with the entry queue.
 */

export type AttachmentOutcome =
  | { status: "uploaded"; id: string }
  /** Kept on the device; `id` names it there, when the caller is `attach`. */
  | { status: "queued"; id?: string }
  | { status: "rejected"; messageKey: string; params?: MessageParams };

/**
 * Most bytes of photographs the device keeps waiting, across every account.
 *
 * Photographs are compressed before they are kept, so this is hundreds of
 * receipts; a phone that reaches it has not seen a network for a long time, and
 * the manager should hear that now rather than find the browser's own storage
 * limit later.
 */
export const MAX_PENDING_PHOTO_BYTES = 100 * 1024 * 1024;
const MEGABYTE = 1024 * 1024;

/** Catalogue key for a photograph the device has no room to keep. */
const DEVICE_FULL_KEY = "attachment.deviceFull";

/** Bound on a ticket request. */
const TICKET_TIMEOUT_MS = 30_000;
/**
 * Bound on a confirmation. Longer than a ticket: the server inspects, copies
 * and reads back the object before it answers.
 */
const CONFIRM_TIMEOUT_MS = 60_000;
/**
 * Bound on the upload itself.
 *
 * Megabytes over a weak connection take minutes, and cutting a slow upload off
 * only starts it again from zero. Shorter than the signed URL's own fifteen
 * minutes, so an upload is never still running on a link that has lapsed.
 */
const UPLOAD_TIMEOUT_MS = 10 * 60_000;
/**
 * How long before its expiry a ticket stops being worth a PUT: storage checks
 * the signature when the request arrives, and the device's clock may be off.
 */
const TICKET_EXPIRY_MARGIN_MS = 60_000;
/** How many earlier keys a photograph remembers; one is the usual most. */
const SPENT_KEYS_KEPT = 5;
/**
 * Most tickets one attempt at a photograph asks for: the first, and one more
 * after a restart. A ticket that cannot be used — one that lapses before a PUT
 * could reach storage — is otherwise asked for again at once, for ever.
 */
const TICKETS_PER_ATTEMPT = 2;

type Uploaded = { readonly status: "uploaded"; readonly id: string };

const photos = deliveryQueue<PendingAttachment, Uploaded>({
  lock: "photos",
  table: async () => (await openDatabase()).pendingAttachments,
  gone: (id) => ({ status: "uploaded", id }),
  unnamedRefusal: "errors.INTERNAL",
  send: sendPhoto,
});

/** What the photograph queue did while nobody was waiting on it. */
export const onAttachmentActivity = photos.onActivity;

/** Uploads a refused photograph again at the next drain, once its record can take it. */
export const retryAttachment = photos.retry;

export const discardAttachment = photos.discard;

// ---------------------------------------------------------------------------
// Capture.
// ---------------------------------------------------------------------------

/**
 * Keeps one photograph on the device, then sends it.
 *
 * Resolves with the server's verdict when it arrives within `waitMs`, and with
 * `queued` otherwise, while the upload carries on. A refusal the picker hears
 * about is taken back out of the queue, because the picker says why; one that
 * arrives later — wait elapsed, or the picker gone (`signal` aborted) — stays,
 * shown as refused by the sync badge.
 */
export async function attach(
  item: {
    blob: Blob;
    contentType: string;
    fileName: string | null;
    subject: Record<string, string>;
    day: BusinessDay;
  },
  {
    waitMs = FOREGROUND_WAIT_MS,
    signal,
  }: { waitMs?: number; signal?: AbortSignal | undefined } = {},
): Promise<AttachmentOutcome> {
  // With no account named there is nobody to keep the photograph for, or to
  // send it as.
  const owner = queueOwner();
  if (!owner) return { status: "rejected", messageKey: "errors.NON_AUTHENTICATED" };

  const record: PendingAttachment = {
    id: crypto.randomUUID(),
    blob: item.blob,
    contentType: item.contentType,
    fileName: item.fileName,
    subject: item.subject,
    day: item.day,
    ownerId: owner,
    queuedAt: Date.now(),
    attempts: 0,
    sizeBytes: item.blob.size,
  };

  const refused = await keep(record);
  if (refused) return refused;
  const outcome = await photos.deliverWithin(record.id, waitMs, signal);
  return outcome.status === "queued" ? { status: "queued", id: record.id } : outcome;
}

/** The refusal for a photograph the device has no room for. */
function deviceFull(): Extract<AttachmentOutcome, { status: "rejected" }> {
  return {
    status: "rejected",
    messageKey: DEVICE_FULL_KEY,
    params: { limit: MAX_PENDING_PHOTO_BYTES / MEGABYTE },
  };
}

/** Writes the photograph to the device, or says why it cannot. */
async function keep(record: PendingAttachment): Promise<AttachmentOutcome | null> {
  try {
    const database = await openDatabase();
    return await database.transaction("rw", database.pendingAttachments, async () => {
      let held = 0;
      await database.pendingAttachments.each((row) => {
        held += row.sizeBytes ?? row.blob.size;
      });
      if (held + record.blob.size > MAX_PENDING_PHOTO_BYTES) return deviceFull();
      await database.pendingAttachments.add(record);
      return null;
    });
  } catch (error) {
    if (isQuotaError(error)) return deviceFull();
    throw error;
  }
}

function isQuotaError(error: unknown): boolean {
  for (
    let current = error;
    current instanceof Error;
    current = (current as { inner?: unknown }).inner
  ) {
    if (current.name === "QuotaExceededError") return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// The upload's three moves.
// ---------------------------------------------------------------------------

/** The account-naming header, from the photograph's own tag. */
function headersFor(item: PendingAttachment): Record<string, string> {
  return { "content-type": "application/json", ...ownerHeaders(item.ownerId) };
}

/** How one move went: through, or the reason it did not get there. */
type Step = { readonly kind: "done" } | { readonly kind: "unreachable" } | AttachmentVerdict;

/** A move that did not get through, and says nothing more about which key to use. */
type Holdup = Exclude<Step, { kind: "done" | "restart" | "reused" }>;

/** Asks for a ticket, and hands back the upload progress to keep. */
async function requestTicket(
  item: PendingAttachment,
): Promise<
  | { readonly kind: "unreachable" }
  | AttachmentVerdict
  | { readonly kind: "ticket"; readonly upload: PendingUploadProgress }
> {
  // The door's own rule, applied here first: a type or a size the route
  // refuses is answered there with a bare "invalid input", where the domain
  // says which it was. It also makes the type one the request can carry.
  const judged = judgeAttachment(item.contentType, item.sizeBytes ?? item.blob.size);
  if (!judged.accepted) {
    const { messageKey, params } = judged.refusal;
    return { kind: "refused", messageKey, ...(params ? { params } : {}) };
  }

  let response: Response;
  let body: Partial<{
    key: unknown;
    url: unknown;
    expiresInSeconds: unknown;
    code: unknown;
    messageKey: unknown;
    params: unknown;
  }>;
  try {
    response = await fetch("/api/attachments", {
      method: "POST",
      headers: headersFor(item),
      body: JSON.stringify({
        intent: "ticket",
        contentType: judged.contentType,
        sizeBytes: item.sizeBytes ?? item.blob.size,
        day: item.day,
      } satisfies AttachmentTicketRequest),
      signal: AbortSignal.timeout(TICKET_TIMEOUT_MS),
    });
    body = await readBody(response);
  } catch {
    return { kind: "unreachable" };
  }

  if (!response.ok) return interpretAttachmentFailure(response.status, body);
  // A 200 that is not a ticket came from a portal, not from here.
  if (typeof body.key !== "string" || typeof body.url !== "string") return { kind: "unreachable" };
  // A ticket with no lifetime, or one too short to be used before it lapses,
  // is a server not making sense: asked for again at once it would be the
  // same, so the photograph waits out a backoff instead.
  const lifetimeMs =
    typeof body.expiresInSeconds === "number" ? body.expiresInSeconds * 1000 : Number.NaN;
  if (!(lifetimeMs > TICKET_EXPIRY_MARGIN_MS)) return { kind: "retry" };
  return {
    kind: "ticket",
    upload: {
      key: body.key,
      url: body.url,
      expiresAt: Date.now() + lifetimeMs,
      stored: false,
    },
  };
}

/** Sends the bytes to storage. */
async function putBytes(
  item: PendingAttachment,
  upload: PendingUploadProgress,
): Promise<
  | { readonly kind: "done" }
  | { readonly kind: "unreachable" }
  | { readonly kind: "retry" }
  | { readonly kind: "restart" }
> {
  let response: Response;
  try {
    // Straight to storage: the bytes never pass through the application
    // server, and no session goes with them.
    response = await fetch(upload.url, {
      method: "PUT",
      headers: { "content-type": item.contentType },
      body: item.blob,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch {
    return { kind: "unreachable" };
  }
  if (response.ok) return { kind: "done" };
  // A store in trouble keeps the ticket for another try; anything else — a
  // signature past its time, a URL refused — needs another ticket.
  if (response.status >= 500 || response.status === 408 || response.status === 429) {
    return { kind: "retry" };
  }
  return { kind: "restart" };
}

/** Tells the application what arrived under `key`. */
async function confirm(item: PendingAttachment, key: string): Promise<Step> {
  let response: Response;
  let body: Partial<{ attachment: unknown; code: unknown; messageKey: unknown; params: unknown }>;
  try {
    response = await fetch("/api/attachments", {
      method: "POST",
      headers: headersFor(item),
      // No file name: the server does not keep one.
      body: JSON.stringify({
        intent: "confirm",
        clientMutationId: item.id,
        objectKey: key,
        subject: item.subject,
      } satisfies AttachmentConfirmRequest),
      signal: AbortSignal.timeout(CONFIRM_TIMEOUT_MS),
    });
    body = await readBody(response);
  } catch {
    return { kind: "unreachable" };
  }

  if (!response.ok) return interpretAttachmentFailure(response.status, body);
  // Only the attachment itself, named back, settles the photograph.
  return body.attachment ? { kind: "done" } : { kind: "unreachable" };
}

// ---------------------------------------------------------------------------
// Moving one photograph as far as it will go.
// ---------------------------------------------------------------------------

async function update(
  item: PendingAttachment,
  changes: Partial<PendingAttachment>,
): Promise<PendingAttachment> {
  await (await openDatabase()).pendingAttachments.update(item.id, changes);
  return { ...item, ...changes };
}

/** Drops the current upload, remembering its key when a confirmation was sent for it. */
function abandonUpload(item: PendingAttachment): Partial<PendingAttachment> {
  const upload = item.upload;
  const spent =
    upload?.stored && !(item.spentKeys ?? []).includes(upload.key)
      ? [...(item.spentKeys ?? []), upload.key].slice(-SPENT_KEYS_KEPT)
      : item.spentKeys;
  return { upload: undefined, ...(spent ? { spentKeys: spent } : {}) };
}

/** What one attempt at a photograph came to. */
type PhotoDelivery = Delivery<AttachmentOutcome>;

async function uploaded(item: PendingAttachment): Promise<PhotoDelivery> {
  await (await openDatabase()).pendingAttachments.delete(item.id);
  return { outcome: { status: "uploaded", id: item.id }, sent: 1, reachable: true };
}

/**
 * What to do with a step that did not move the photograph on.
 *
 * `restart` and `reused` are handled where they arise, since what they mean
 * depends on which move answered.
 */
async function settleStep(item: PendingAttachment, step: Holdup): Promise<PhotoDelivery> {
  switch (step.kind) {
    case "unreachable":
      await photos.backOff([item.id]);
      return { outcome: { status: "queued" }, sent: 0, reachable: false };
    case "retry":
      return waitABit(item);
    case "blocked":
      // About the session, not the photograph: no backoff, since trying sooner
      // or later changes nothing until someone signs in.
      return { ...KEPT, blocked: step.blocked };
    case "refused":
      return photos.refuse(item, step.messageKey, step.params);
  }
}

/** Kept, and tried again once a backoff has passed. */
async function waitABit(item: PendingAttachment): Promise<Delivery<Kept>> {
  await photos.backOff([item.id]);
  return KEPT;
}

/**
 * Takes one photograph as far as it will go: from wherever the last attempt
 * stopped, to the server naming it back, or to the first thing in the way.
 *
 * The key is started over at most once per call, and a ticket asked for at
 * most twice, so an upload the store keeps losing — or a server handing out
 * tickets nobody can use — waits for a backoff rather than looping.
 */
async function sendPhoto(start: PendingAttachment): Promise<PhotoDelivery> {
  let item = start;
  let restarted = false;
  let tickets = 0;

  const restart = async (): Promise<PhotoDelivery | null> => {
    item = await update(item, abandonUpload(item));
    if (restarted) return waitABit(item);
    restarted = true;
    return null;
  };

  for (;;) {
    // Never under another account's session: a tab whose account has changed
    // since the drain began leaves the photograph for its owner.
    if (!ownedBy(item, queueOwner())) return KEPT;

    const upload = item.upload;

    if (upload?.stored) {
      const step = await confirm(item, upload.key);
      if (step.kind === "done") return uploaded(item);
      if (step.kind === "restart") {
        const stop = await restart();
        if (stop) return stop;
        continue;
      }
      if (step.kind === "reused") return confirmSpentKeys(item);
      return settleStep(item, step);
    }

    if (upload && upload.expiresAt - TICKET_EXPIRY_MARGIN_MS > Date.now()) {
      const step = await putBytes(item, upload);
      if (step.kind === "done") {
        item = await update(item, { upload: { ...upload, stored: true } });
        continue;
      }
      if (step.kind === "restart") {
        const stop = await restart();
        if (stop) return stop;
        continue;
      }
      return settleStep(item, step);
    }

    // No ticket, or one that has lapsed before its bytes were taken: a
    // confirmation was never sent for it, so nothing is lost with it.
    if (tickets === TICKETS_PER_ATTEMPT) return waitABit(item);
    tickets += 1;
    const ticket = await requestTicket(item);
    if (ticket.kind === "ticket") {
      item = await update(item, { upload: ticket.upload });
      continue;
    }
    // A ticket request never answers these; read as a server not making sense.
    if (ticket.kind === "restart" || ticket.kind === "reused") return waitABit(item);
    return settleStep(item, ticket);
  }
}

/**
 * The server holds this photograph's mutation id with another key: a
 * confirmation the device gave up waiting for was recorded after all. Asking
 * again under each earlier key is how the device hears it named back.
 */
async function confirmSpentKeys(item: PendingAttachment): Promise<PhotoDelivery> {
  for (const key of [...(item.spentKeys ?? [])].reverse()) {
    const step = await confirm(item, key);
    if (step.kind === "done") return uploaded(item);
    if (step.kind === "unreachable" || step.kind === "retry" || step.kind === "blocked") {
      return settleStep(item, step);
    }
  }
  return photos.refuse(item, MUTATION_REUSED_KEY);
}

// ---------------------------------------------------------------------------
// Draining.
// ---------------------------------------------------------------------------

/**
 * Sends every photograph this account has waiting.
 *
 * One at a time, unlike the entry queue: photographs are megabytes, and a
 * returning connection is often a weak one that a burst of parallel uploads
 * would simply knock over. A photograph the server refused is not uploaded
 * again on every drain — only when somebody asks — and items still inside a
 * backoff window are left unless `force` says otherwise. The first photograph
 * that cannot get through stops the drain: the rest would fare no better.
 */
export function flushAttachments({
  force = false,
}: {
  /** Upload what is inside its backoff window too; the manager's own "send now". */
  readonly force?: boolean;
} = {}): Promise<FlushSummary> {
  return photos.locked(() => flushAttachmentsLocked(force));
}

async function flushAttachmentsLocked(force: boolean): Promise<FlushSummary> {
  const queued = await photos.listOwned();
  const database = await openDatabase();
  let sent = 0;
  let reachable = true;
  let blocked: FlushBlock | undefined;
  const now = Date.now();

  for (const listed of queued) {
    // Read afresh: an upload ahead of it may have taken minutes, and a
    // photograph the manager discarded meanwhile must not be sent after all.
    const item = await database.pendingAttachments.get(listed.id);
    if (!item) continue;
    if (item.rejectedReasonKey != null) continue;
    if (!force && isFlushDeferred(item, now)) continue;

    const delivery = await sendPhoto(item);
    sent += delivery.sent;
    if (delivery.outcome.status === "queued") {
      reachable = delivery.reachable;
      blocked = delivery.blocked;
      break;
    }
  }

  return photos.summarise(sent, { reachable, ...(blocked ? { blocked } : {}) });
}
