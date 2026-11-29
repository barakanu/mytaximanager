import { SYNC_BATCH_LIMIT } from "@mtm/domain/sync";
import type { QueuedOperationDraft } from "@mtm/domain/validation";
import { isFlushDeferred, isHeldForUndo } from "@mtm/domain/offline/backoff";
import {
  type DeliveryOutcome,
  type FlushBlock,
  type ReceivedBody,
  type SubmitOutcome,
  UNANSWERED_KEY,
  blockedBy,
  interpretSubmitResponse,
  planFlush,
  readBody,
} from "@mtm/domain/offline/outcome";
import { namedQueueOwner, ownerHeaders } from "@mtm/domain/offline/owner";
import type { PendingMutation } from "./db";
import { type Delivery, type FlushSummary, deliveryQueue } from "./delivery";
import { openDatabase } from "./open-database";
import { markSettled } from "./settled-at";

/**
 * Sending operations, with the network treated as optional.
 *
 * Every operation is written to the on-device queue before anything is sent,
 * and leaves it when `/api/sync` names it back as applied or duplicate — or in
 * one of the two ways a manager chooses: an undo inside a one-tap entry's
 * hold, or a refusal handed back to the form still showing what was typed.
 * What the manager typed therefore exists somewhere durable from the moment he
 * taps, whatever happens next: a phone locked mid-request, a PWA killed by the
 * system, a request that takes a minute to fail. Because each operation carries
 * a client-minted identifier the server treats a replay as a no-op, so sending
 * the same entry again can never duplicate a day's takings.
 *
 * A form waits a few seconds for the server, so that on a working connection
 * the answer — accepted, or refused with a reason next to the field — is what
 * the manager sees. Past that, the form reads "on this device" and the queue
 * keeps trying on its own. The waiting, the lock, the backoff and the
 * announcements are `delivery.ts`'s, shared with the photograph queue.
 */

/**
 * How long one request may go unanswered before it counts as unreachable.
 *
 * Generous, because a full batch applied one operation at a time takes a while
 * and aborting a request the server is still working through only earns a
 * replay. Bounded, because a connection that swallows requests must not keep
 * the queue — and the lock on it — for good.
 */
const SYNC_TIMEOUT_MS = 60_000;

/**
 * How long a form waits for the server before saying the entry is kept on the
 * device. Long enough for a slow but working connection to answer, short enough
 * that a manager standing in the yard is not left watching a spinner.
 */
export const FOREGROUND_WAIT_MS = 8_000;

/** How long a one-tap entry can be taken back before it is sent. */
const UNDO_WINDOW_MS = 5_000;

/**
 * How long an entry waits for the signed-in layout to name its account: the
 * layout streams after a form that can already be sent, by a frame or two.
 */
const OWNER_WAIT_MS = 2_000;

/**
 * How far past the undo window a held entry stays unsendable.
 *
 * The undo window is enforced twice: by this tab's timer, and by `holdUntil` on
 * the stored row, which every drain in every tab respects. The margin keeps an
 * undo tapped on the last second clear of a drain in another tab deciding, on
 * its own clock, that the hold is over.
 */
const HOLD_MARGIN_MS = 3_000;

const entries = deliveryQueue<PendingMutation, { readonly status: "accepted" }>({
  lock: "entries",
  table: async () => (await openDatabase()).pending,
  gone: () => ({ status: "accepted" }),
  unnamedRefusal: "errors.INVALID_INPUT",
  send: sendOne,
});

/** What the entry queue did while nobody was waiting on it. */
export const onQueueActivity = entries.onActivity;

/** What this account still has on the device, oldest first. */
export const listPending = entries.listOwned;

/** Sends a refused operation again, at the next drain. */
export const retry = entries.retry;

/** Removes an operation the manager has chosen to abandon. */
export const discard = entries.discard;

/**
 * The shared schemas, loaded the first time something is about to be kept.
 *
 * The same rules the server applies, so a form cannot queue what the server
 * will refuse at the next reconnection — an amount of zero typed offline used
 * to wait on the device for hours only to be turned away. Loaded on demand
 * because they carry the whole of Zod, which no page needs merely to render.
 */
async function loadValidation() {
  const { parseQueuedOperation } = await import("@mtm/domain/validation");
  return parseQueuedOperation;
}

/**
 * Fetches the schemas ahead of need, so they are in the cache when the network
 * is not. `use-sync` calls it once the queue holds something to send: that is
 * when the next entry is likely to be typed with no network.
 */
export function preloadValidation(): void {
  void loadValidation().catch(() => undefined);
}

/**
 * The refusal the server would give, decided on the device.
 *
 * `null` when the operation passes — or when the schemas cannot be loaded at
 * all: a phone that went offline before they were ever fetched still records,
 * and the server judges the entry when it arrives, as it always does.
 */
async function refusalOf(operation: QueuedOperationDraft): Promise<SubmitOutcome | null> {
  let parse: Awaited<ReturnType<typeof loadValidation>>;
  try {
    parse = await loadValidation();
  } catch {
    return null;
  }
  const parsed = parse(operation);
  // With the refusal per field: the form still has every field on screen, and
  // "there is an error in the form" beside a save button is a search.
  return parsed.valid
    ? null
    : { status: "rejected", messageKey: parsed.messageKey, fieldErrors: parsed.fieldErrors };
}

/** An operation the device would not keep: refused by the rules, or with no account to keep it for. */
async function screen(operation: QueuedOperationDraft): Promise<SubmitOutcome | string> {
  const refused = await refusalOf(operation);
  if (refused) return refused;
  // The signed-in layout names the account, sometimes a moment after the form
  // is live; with no account by then there is nobody to keep the entry for, or
  // to send it as.
  return (
    (await namedQueueOwner(OWNER_WAIT_MS)) ?? {
      status: "rejected",
      messageKey: "errors.NON_AUTHENTICATED",
    }
  );
}

/**
 * Records one operation: kept on the device first, then sent.
 *
 * Resolves with the server's verdict when it arrives within the foreground
 * wait, and with `queued` otherwise. A refusal the form hears about is taken
 * back out of the queue, because the form keeps what was typed and shows why;
 * one that arrives after the form has moved on — wait elapsed, or the screen
 * gone (`signal` aborted) — stays queued and is shown by the sync badge instead.
 */
export async function submit(
  operation: QueuedOperationDraft,
  {
    waitMs = FOREGROUND_WAIT_MS,
    signal,
  }: { waitMs?: number; signal?: AbortSignal | undefined } = {},
): Promise<SubmitOutcome> {
  const owner = await screen(operation);
  if (typeof owner !== "string") return owner;

  await enqueue(operation, owner);
  return entries.deliverWithin(operation.payload.clientMutationId, waitMs, signal);
}

/** A kept entry that can still be taken back. */
export interface HeldEntry {
  readonly id: string;
  /** When the undo window closes and the entry is sent. */
  readonly releasesAt: number;
  /**
   * What became of it: `withdrawn` after an undo, otherwise what `submit`
   * would have answered once the entry was released.
   */
  readonly outcome: Promise<SubmitOutcome | { readonly status: "withdrawn" }>;
  /** Takes the entry back. False when it is too late: it has been, or may be being, sent. */
  undo(): Promise<boolean>;
  /**
   * Closes the undo window now. `detached` when the screen that would show the
   * answer is going away: the entry is sent with nobody to hand a refusal to,
   * so a refusal stays on the device, shown as refused, rather than being
   * taken out of the queue for a form that no longer exists.
   */
  release(options?: { readonly detached?: boolean }): void;
}

/**
 * Records one operation that stays unsent, and can be undone, for a few seconds.
 *
 * For a one-tap entry, where a thumb landing on the wrong card is the likeliest
 * mistake and a reversing entry with a reason is a heavy way to correct it. The
 * entry is on the device from the tap — a phone that dies inside the window
 * sends it at the next drain, because nothing on the device can tell a mistaken
 * tap from a real one once the screen showing the undo is gone.
 */
export async function hold(
  operation: QueuedOperationDraft,
  { holdMs = UNDO_WINDOW_MS, waitMs = FOREGROUND_WAIT_MS } = {},
): Promise<HeldEntry | Extract<SubmitOutcome, { status: "rejected" }>> {
  const owner = await screen(operation);
  if (typeof owner !== "string") {
    return owner as Extract<SubmitOutcome, { status: "rejected" }>;
  }

  const id = operation.payload.clientMutationId;
  const releasesAt = Date.now() + holdMs;
  const holdUntil = releasesAt + HOLD_MARGIN_MS;
  await enqueue(operation, owner, holdUntil);

  let state: "held" | "released" | "withdrawn" = "held";
  // Aborted when the screen goes away after the window has closed: a refusal
  // arriving then has nobody to be handed to, so it stays on the device.
  const listening = new AbortController();
  let settle!: (outcome: SubmitOutcome | { readonly status: "withdrawn" }) => void;
  const outcome = new Promise<SubmitOutcome | { readonly status: "withdrawn" }>((resolve) => {
    settle = resolve;
  });

  const release = ({ detached = false }: { readonly detached?: boolean } = {}) => {
    if (state !== "held") {
      if (detached && state === "released") listening.abort();
      return;
    }
    state = "released";
    clearTimeout(timer);
    void (async () => {
      try {
        await (await openDatabase()).pending.update(id, { holdUntil: undefined });
        if (detached) {
          settle({ status: "queued" });
          await entries.deliverDetached(id);
          return;
        }
        settle(await entries.deliverWithin(id, waitMs, listening.signal));
      } catch {
        settle({ status: "queued" });
      }
    })();
  };

  const undo = async () => {
    if (state !== "held") return false;
    clearTimeout(timer);
    state = "withdrawn";
    let withdrawn: boolean;
    try {
      const database = await openDatabase();
      withdrawn = await database.transaction("rw", database.pending, async () => {
        const item = await database.pending.get(id);
        // Half the margin: an undo past it could meet a drain elsewhere that has
        // just judged the hold over.
        if (!item?.holdUntil || Date.now() >= item.holdUntil - HOLD_MARGIN_MS / 2) return false;
        await database.pending.delete(id);
        return true;
      });
    } catch {
      // The device's database failed: the entry is still where it was written,
      // so it is not taken back. It goes as if the window had closed.
      withdrawn = false;
    }
    if (withdrawn) {
      settle({ status: "withdrawn" });
      return true;
    }
    state = "held";
    release();
    return false;
  };

  const timer = setTimeout(release, holdMs);
  return { id, releasesAt, outcome, undo, release };
}

async function enqueue(operation: QueuedOperationDraft, ownerId: string, holdUntil?: number) {
  const record: PendingMutation = {
    id: operation.payload.clientMutationId,
    kind: operation.kind,
    payload: operation.payload,
    ownerId,
    queuedAt: Date.now(),
    attempts: 0,
    ...(holdUntil === undefined ? {} : { holdUntil }),
  };
  // `put` rather than `add`: a form that sends the same mutation id again after
  // a refusal it corrected replaces the entry rather than failing.
  await (await openDatabase()).pending.put(record);
}

/**
 * Sends one entry on its own and records on the device what the answer means.
 *
 * The same rules as a batch, read through `interpretSubmitResponse`, with one
 * addition a lone entry allows: an error from the application itself, about a
 * request carrying nothing else, is about this entry.
 */
async function sendOne(item: PendingMutation): Promise<Delivery<DeliveryOutcome>> {
  let response: Response;
  let body: ReceivedBody;
  try {
    response = await postOperations([{ kind: item.kind, payload: item.payload }], item.ownerId);
    body = await readBody<ReceivedBody>(response);
  } catch {
    return { outcome: { status: "queued" }, sent: 0, reachable: false };
  }

  const blocked = blockedBy(response.status, body);
  if (blocked) return { outcome: { status: "queued" }, sent: 0, reachable: true, blocked };

  const outcome = interpretSubmitResponse(response.status, body, item.id);
  switch (outcome.status) {
    case "accepted": {
      const database = await openDatabase();
      // Said before the entry is taken off: see `sendBatch`.
      markSettled();
      await database.pending.delete(item.id);
      return { outcome, sent: 1, reachable: true };
    }
    case "rejected":
      return entries.refuse(item, outcome.messageKey, outcome.params);
    case "queued": {
      // The application's results, without this entry in them: counted, and
      // given up on past a few (`unanswered` in `delivery.ts`).
      if (response.ok && Array.isArray(body.results)) {
        const { unanswered } = planFlush([item.id], body.results);
        if (unanswered.length > 0) {
          const givenUp = await entries.unanswered(unanswered);
          return givenUp.has(item.id)
            ? {
                outcome: { status: "rejected", messageKey: UNANSWERED_KEY },
                sent: 0,
                reachable: true,
              }
            : { outcome, sent: 0, reachable: true };
        }
      }
      await entries.backOff([item.id]);
      // A 200 without the application's results in it came from something
      // else: a network, but not one that leads here.
      return { outcome, sent: 0, reachable: !response.ok || Array.isArray(body.results) };
    }
  }
}

function postOperations(
  operations: readonly Pick<QueuedOperationDraft, "kind" | "payload">[],
  ownerId: string | undefined,
): Promise<Response> {
  return fetch("/api/sync", {
    method: "POST",
    headers: { "content-type": "application/json", ...ownerHeaders(ownerId) },
    body: JSON.stringify({ operations }),
    signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
  });
}

export interface FlushOptions {
  /**
   * Send what is inside its backoff window too. For the manager's own "send
   * now": the backoff is the device's caution after an answer that settled
   * nothing, and he may judge the moment better than the timer does. An entry
   * still held for an undo is another matter — see `isHeldForUndo` — and is
   * never sent early; nor is anything sent under another account's session, or
   * once the server has said it will take nothing from this one.
   */
  readonly force?: boolean;
}

/**
 * Drains the queue.
 *
 * Batches go up one request at a time, so a reconnection costs one round trip
 * per batch rather than one per entry — the connection may not stay up for
 * long — and a queue longer than a batch keeps going until nothing is left to
 * send or a batch settles nothing. No entry goes up twice in one drain, so the
 * few a server keeps failing on cannot lead every batch; a batch the server
 * abandoned part-way is followed by one more, for the entries it never reached.
 * Items the server has refused are not sent again until somebody asks for a
 * retry; items still inside a backoff window, or still held for an undo, wait
 * for a later drain unless `force` says otherwise.
 */
export function flush({ force = false }: FlushOptions = {}): Promise<FlushSummary> {
  return entries.locked(() => flushLocked(force));
}

type BatchOutcome =
  | {
      readonly kind: "answered";
      readonly progressed: boolean;
      readonly settled: number;
      /** The ids the server abandoned the batch before reaching. */
      readonly untried: readonly string[];
    }
  /** Nothing from the application came back: no answer, or someone else's. */
  | { readonly kind: "unreachable" }
  /** The application, or the gateway in front of it, failed to answer properly. */
  | { readonly kind: "serverError" }
  | { readonly kind: "blocked"; readonly blocked: FlushBlock };

async function flushLocked(force: boolean): Promise<FlushSummary> {
  let sent = 0;
  /** What this drain has already put to the server, and had an answer for. */
  const tried = new Set<string>();
  /**
   * Whether the entries a batch was abandoned before reaching have already gone
   * up again in this drain. Once only: a server failing on everything must not
   * be asked again for each hundred entries behind the first three. It is also
   * what ends the loop should a batch ever answer `skipped` without anything
   * having failed.
   */
  let abandonedResent = false;

  for (;;) {
    const queued = await listPending();
    const waiting = queued.filter((item) => item.rejectedReasonKey == null);
    const now = Date.now();
    const ready = waiting.filter(
      (item) =>
        !tried.has(item.id) && (force ? !isHeldForUndo(item, now) : !isFlushDeferred(item, now)),
    );

    if (ready.length === 0) {
      return entries.summarise(sent, {
        reachable: true,
        deferred: sent === 0 && tried.size === 0 && waiting.length > 0,
      });
    }

    const batch = ready.slice(0, SYNC_BATCH_LIMIT);
    const outcome = await sendBatch(batch);

    if (outcome.kind === "blocked") {
      return entries.summarise(sent, { reachable: true, blocked: outcome.blocked });
    }
    // The batch was put inside a backoff: the summary says when it ends, or
    // nothing wakes the queue on a phone that stays online and on screen
    // through a 502.
    if (outcome.kind !== "answered") {
      return entries.summarise(sent, { reachable: outcome.kind === "serverError" });
    }

    sent += outcome.settled;
    const untried = new Set(outcome.untried);
    for (const item of batch) if (!untried.has(item.id)) tried.add(item.id);
    const resendAbandoned = untried.size > 0 && !abandonedResent;
    if (resendAbandoned) abandonedResent = true;
    if (!resendAbandoned && (!outcome.progressed || ready.length <= SYNC_BATCH_LIMIT)) {
      return entries.summarise(sent, { reachable: true });
    }
  }
}

async function sendBatch(batch: readonly PendingMutation[]): Promise<BatchOutcome> {
  let response: Response;
  let body: ReceivedBody;
  try {
    // The operation alone: the device's bookkeeping about it stays on the device.
    // Every item in a batch has the same owner — `listPending` filtered them to
    // one — so the first names the account the whole request is sent for.
    response = await postOperations(
      batch.map(({ kind, payload }) => ({ kind, payload })),
      batch[0]?.ownerId,
    );
    body = await readBody<ReceivedBody>(response);
  } catch {
    return { kind: "unreachable" };
  }

  // Nothing about the entries themselves: a lapsed session, an account that
  // may not record, or a session that is now someone else's. Retrying sooner or
  // later changes nothing until that does, so the entries keep their place
  // without a backoff.
  const blocked = blockedBy(response.status, body);
  if (blocked) return { kind: "blocked", blocked };

  // Anything that is not a proper answer — a 5xx, a 4xx from something in
  // between, a 200 from a portal with no results in it — slows the retries
  // down and keeps every entry. A portal's 200 is reported as unreachable: the
  // browser has a network, but not one that leads here.
  if (!response.ok || !Array.isArray(body.results)) {
    await entries.backOff(batch.map((item) => item.id));
    return { kind: response.ok ? "unreachable" : "serverError" };
  }

  const plan = planFlush(
    batch.map((item) => item.id),
    body.results,
  );
  const database = await openDatabase();

  if (plan.settled.length > 0) {
    // For a page asked for a moment too early to have been rendered with them.
    // Said before they are taken off the device, with nothing awaited in
    // between: a page being left can be torn down while the removal is under
    // way, and an entry gone with nothing said is in neither place on the page
    // that follows. Said and not yet gone, it is still under "on this device",
    // and the next drain hears the server call it a duplicate.
    markSettled();
    await database.pending.bulkDelete(plan.settled);
  }
  if (plan.rejected.length > 0) {
    // The server will not accept these as they stand. They are kept and shown
    // rather than dropped silently, so the manager can correct or discard them.
    await database.pending.bulkUpdate(
      plan.rejected.map((item) => ({
        key: item.id,
        changes: {
          rejectedReasonKey: item.messageKey,
          rejectedParams: item.params,
        } satisfies Partial<PendingMutation>,
      })),
    );
  }
  if (plan.retryLater.length > 0) await entries.backOff(plan.retryLater);
  const givenUp = plan.unanswered.length > 0 ? await entries.unanswered(plan.unanswered) : null;

  return {
    kind: "answered",
    progressed: plan.settled.length + plan.rejected.length + (givenUp?.size ?? 0) > 0,
    settled: plan.settled.length,
    untried: plan.untried,
  };
}
