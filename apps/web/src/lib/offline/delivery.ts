import type { Table } from "dexie";
import type { MessageParams } from "@mtm/domain/sync";
import { errorName } from "@mtm/domain/errors";
import {
  earliestAttemptAt,
  flushDelayMs,
  isFlushDeferred,
  nextAttemptAmong,
} from "@mtm/domain/offline/backoff";
import {
  type FlushBlock,
  UNANSWERED_KEY,
  UNANSWERED_SENDS_LIMIT,
} from "@mtm/domain/offline/outcome";
import { ownedBy, queueOwner } from "@mtm/domain/offline/owner";
import { log } from "@mtm/platform/observability";
import { reportReachability } from "./connectivity";
import { type QueueName, withQueueLock } from "./lock";

/**
 * What the entry queue and the photograph queue do alike.
 *
 * Both keep an item on the device before anything is sent, send it under the
 * queue's lock, wait a few seconds for the answer on behalf of the form that
 * handed it over, and go on without it — announcing what landed, what was
 * refused and when to try again to whoever shows the queue's state. Written
 * twice, the two copies had already drifted (one spelled the owner header by
 * hand). Here once, generic over the table; `queue.ts` keeps what only an
 * entry does (validation, the undo hold, batches), `attachments.ts` the three
 * moves of an upload.
 */

/** What every row of either queue carries besides its payload. */
export interface QueuedRow {
  /** Also the `clientMutationId` the server names it back by. */
  id: string;
  /** The account that queued it; see `@mtm/domain/offline/owner`. */
  ownerId?: string | undefined;
  queuedAt: number;
  attempts: number;
  /** Earliest moment it may be sent again, after an answer that settled nothing. */
  nextRetryAt?: number | undefined;
  /** Set while a one-tap entry can still be undone; photographs never are. */
  holdUntil?: number | undefined;
  /** Set when the server refused it; it is not sent again until retried. */
  rejectedReasonKey?: string;
  rejectedParams?: MessageParams | undefined;
  /** Answers from the application that did not name it; see `unanswered`. */
  unansweredSends?: number;
}

/**
 * What a queue did while nobody was waiting on it.
 *
 * A form stops listening after `FOREGROUND_WAIT_MS`; what it handed over may
 * land a minute later. Whoever shows the queue's state — the sync badge, a page
 * that must refresh to show the server's row — hears it here.
 */
export interface QueueActivity {
  readonly sent: number;
  /** False when the request never got an answer from the application. */
  readonly reachable: boolean;
  /** The server answered, and will not take anything from this session. */
  readonly blocked?: FlushBlock;
  /** When an item this send put inside a backoff may go again. */
  readonly nextAttemptAt?: number;
}

/** A drain's account of itself. */
export interface FlushSummary extends QueueActivity {
  /** What this account still has on the device, refused items included. */
  readonly remaining: number;
  /** True when nothing was sent because every waiting item is held back. */
  readonly deferred?: boolean;
}

/** Still on the device, and not refused. */
export interface Kept {
  readonly status: "queued";
}

/** Refused by the application, with the reason its message needs. */
export interface Refused {
  readonly status: "rejected";
  readonly messageKey: string;
  readonly params?: MessageParams;
}

/** How far one send got, and what it found out about the network on the way. */
export interface Delivery<Outcome> extends QueueActivity {
  readonly outcome: Outcome;
}

/** Nothing was sent, and the item is still on the device. */
export const KEPT: Delivery<Kept> = { outcome: { status: "queued" }, sent: 0, reachable: true };

/** Hands an outcome to the caller still waiting; false when nobody is. */
type Answer<Outcome> = (outcome: Outcome) => boolean;

interface DeliverySpec<Row extends QueuedRow, Done extends { readonly status: string }> {
  readonly lock: QueueName;
  /** The queue's table, from the database opened on first use (`open-database.ts`). */
  readonly table: () => Promise<Table<Row, string, unknown>>;
  /** What a caller hears about an item already gone: a drain that ran first had it named back. */
  gone(id: string): Done;
  /** The key a stored refusal is shown with when it names none. */
  readonly unnamedRefusal: string;
  /**
   * Takes one item as far as it will go and records on the device what the
   * answer means. Called under the queue's lock, with an item this tab may
   * send: its owner's, not refused, and not held back.
   */
  send(row: Row): Promise<Delivery<Done | Kept | Refused>>;
}

function isRefused(outcome: { readonly status: string }): outcome is Refused {
  return outcome.status === "rejected";
}

export function deliveryQueue<Row extends QueuedRow, Done extends { readonly status: string }>(
  spec: DeliverySpec<Row, Done>,
) {
  type Outcome = Done | Kept | Refused;
  const listeners = new Set<(activity: QueueActivity) => void>();

  function announce(activity: QueueActivity): void {
    for (const listener of listeners) listener(activity);
  }

  /** What this account has on the device, oldest first. */
  async function listOwned(): Promise<Row[]> {
    const owner = queueOwner();
    const table = await spec.table();
    return (await table.orderBy("queuedAt").toArray()).filter((row) => ownedBy(row, owner));
  }

  /** Pushes each item's next attempt further out, reading its count afresh. */
  async function backOff(ids: readonly string[]): Promise<void> {
    const now = Date.now();
    await (
      await spec.table()
    )
      .where(":id")
      .anyOf([...ids])
      .modify((row) => {
        row.attempts += 1;
        row.nextRetryAt = now + flushDelayMs(row.attempts);
      });
  }

  /**
   * Counts an answer from the application that named none of these items.
   *
   * Each is backed off like any answer that settled nothing, until the
   * `UNANSWERED_SENDS_LIMIT`th such answer: the server cannot read it, and no
   * later send will change that, so it is marked refused (`UNANSWERED_KEY`)
   * and shown, to be checked against the journal, retried or discarded.
   * Returns the ids given up on.
   */
  async function unanswered(ids: readonly string[]): Promise<Set<string>> {
    const now = Date.now();
    const givenUp = new Set<string>();
    await (
      await spec.table()
    )
      .where(":id")
      .anyOf([...ids])
      .modify((row) => {
        row.unansweredSends = (row.unansweredSends ?? 0) + 1;
        if (row.unansweredSends >= UNANSWERED_SENDS_LIMIT) {
          row.rejectedReasonKey = UNANSWERED_KEY;
          delete row.rejectedParams;
          givenUp.add(row.id);
          return;
        }
        row.attempts += 1;
        row.nextRetryAt = now + flushDelayMs(row.attempts);
      });
    return givenUp;
  }

  /** Marks an item refused; it stays, and is shown, until somebody retries or discards it. */
  async function refuse(
    row: Row,
    messageKey: string,
    params?: MessageParams,
  ): Promise<Delivery<Refused>> {
    await (
      await spec.table()
    ).update(row.id, (stored) => {
      stored.rejectedReasonKey = messageKey;
      if (params) stored.rejectedParams = params;
      else delete stored.rejectedParams;
    });
    return {
      outcome: { status: "rejected", messageKey, ...(params ? { params } : {}) },
      sent: 0,
      reachable: true,
    };
  }

  /**
   * Hands a stored refusal to the form still showing what was typed, and takes
   * the item back out of the queue with it; with nobody waiting, it stays on
   * the device, shown as refused.
   */
  async function settleRefusal(row: Row, answer: Answer<Outcome>): Promise<Delivery<Refused>> {
    // Opened before the caller is answered, so the item leaves the queue in
    // the same moment the form is handed its refusal.
    const table = await spec.table();
    const refusal: Refused = {
      status: "rejected",
      messageKey: row.rejectedReasonKey ?? spec.unnamedRefusal,
      ...(row.rejectedParams ? { params: row.rejectedParams } : {}),
    };
    if (answer(refusal)) await table.delete(row.id);
    return { outcome: refusal, sent: 0, reachable: true };
  }

  async function deliver(id: string, answer: Answer<Outcome>): Promise<void> {
    // Under the queue's lock, like a drain: a drain started by the page
    // mounting or the network returning must not send the same item alongside.
    const table = await spec.table();
    const result = await withQueueLock(spec.lock, async (): Promise<Delivery<Outcome>> => {
      const row = await table.get(id);
      if (!row) return { outcome: spec.gone(id), sent: 0, reachable: true };
      // Never under another account's session: this item may have waited on
      // the lock, or in its undo window, while the tab changed hands. It stays
      // on the device for the account that queued it.
      if (!ownedBy(row, queueOwner())) return KEPT;
      if (row.rejectedReasonKey != null) return settleRefusal(row, answer);
      if (isFlushDeferred(row)) return KEPT;

      const delivery = await spec.send(row);
      if (isRefused(delivery.outcome)) {
        const refused = await table.get(id);
        return refused ? settleRefusal(refused, answer) : delivery;
      }
      return delivery;
    });

    // Whether the application answered is news whoever is listening wants,
    // including the form about to be told `queued`: "sending" and "will send
    // when the network returns" are different sentences. Before the form is
    // answered, so it reads the fresh fact.
    reportReachability(result.reachable);
    // An item left waiting after a 5xx or a portal's 200 is inside a backoff,
    // and nothing else wakes the queue when it ends while the phone stays
    // online.
    const kept = result.outcome.status === "queued" ? await table.get(id) : undefined;
    const nextAttemptAt = kept ? nextAttemptAmong([earliestAttemptAt(kept)]) : null;
    if (!answer(result.outcome) || nextAttemptAt !== null) {
      announce({
        sent: result.sent,
        reachable: result.reachable,
        ...(result.blocked ? { blocked: result.blocked } : {}),
        ...(nextAttemptAt === null ? {} : { nextAttemptAt }),
      });
    }
  }

  return {
    listOwned,
    backOff,
    unanswered,
    refuse,

    onActivity(listener: (activity: QueueActivity) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** Runs a drain with the queue to itself; see `lock.ts`. */
    locked<T>(task: () => Promise<T>): Promise<T> {
      return withQueueLock(spec.lock, task);
    },

    /**
     * Sends one kept item, and answers for it within `waitMs`.
     *
     * The send itself is not bounded by the wait: past it, the caller is told
     * `queued` and the request carries on, its result announced to whoever
     * listens. Aborting `signal` is the same as the wait ending: nobody is left
     * to show a refusal beside what was typed, so it stays on the device for
     * the badge.
     */
    deliverWithin(id: string, waitMs: number, signal?: AbortSignal): Promise<Outcome> {
      return new Promise((resolve) => {
        const kept: Kept = { status: "queued" };
        if (signal?.aborted) {
          resolve(kept);
          void deliver(id, () => false).catch((error: unknown) => {
            log("warn", "offline.deliver.failed", { id, error: errorName(error) });
          });
          return;
        }
        let listening = true;
        const answer = (outcome: Outcome): boolean => {
          if (!listening) return false;
          listening = false;
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(outcome);
          return true;
        };
        const onAbort = () => {
          answer(kept);
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        const timer = setTimeout(() => answer(kept), waitMs);

        void deliver(id, answer).catch((error: unknown) => {
          // The device's database closed or filled mid-send: the item is still
          // where it was written, and the next drain reads it afresh. The class
          // reaches the log so a full disk is not silent; the message never does.
          log("warn", "offline.deliver.failed", { id, error: errorName(error) });
          answer(kept);
        });
      });
    },

    /** Sends one kept item with nobody waiting: whatever it meets stays on the device, shown. */
    async deliverDetached(id: string): Promise<void> {
      await deliver(id, () => false).catch((error: unknown) => {
        log("warn", "offline.deliver.failed", { id, error: errorName(error) });
      });
    },

    /** What a drain says once it has stopped: what is left, and when to wake for it. */
    async summarise(
      sent: number,
      found: {
        readonly reachable: boolean;
        readonly blocked?: FlushBlock;
        readonly deferred?: boolean;
      },
    ): Promise<FlushSummary> {
      const left = await listOwned();
      // A blocked session is not waited out: nothing changes until someone
      // signs in, which wakes the queue itself.
      const nextAttemptAt = found.blocked
        ? null
        : nextAttemptAmong(
            left
              .filter((row) => row.rejectedReasonKey == null)
              .map((row) => earliestAttemptAt(row)),
          );
      return {
        sent,
        remaining: left.length,
        reachable: found.reachable,
        ...(found.deferred ? { deferred: true } : {}),
        ...(found.blocked ? { blocked: found.blocked } : {}),
        ...(nextAttemptAt === null ? {} : { nextAttemptAt }),
      };
    },

    /**
     * Sends a refused item again, at the next drain.
     *
     * A refusal is final for the data as it was, not for the world: a
     * motorcycle's service date corrected, a record reopened, and the same
     * item may now be taken.
     */
    async retry(id: string): Promise<void> {
      await (
        await spec.table()
      ).update(id, (row) => {
        delete row.rejectedReasonKey;
        delete row.rejectedParams;
        delete row.nextRetryAt;
        delete row.unansweredSends;
        row.attempts = 0;
      });
    },

    /** Removes an item the manager has chosen to abandon. */
    async discard(id: string): Promise<void> {
      await (await spec.table()).delete(id);
    },
  };
}
