import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYNC_BATCH_LIMIT } from "@mtm/domain/sync";
import type { QueuedOperation } from "@mtm/domain/validation";
import { database, type PendingMutation } from "./db";
import { setQueueOwner } from "@mtm/domain/offline/owner";
import { OTHER_ACCOUNT_KEY, QUEUE_OWNER_HEADER } from "@mtm/domain/sync";
import type { QueueActivity } from "./delivery";
import { entryRow } from "./queue-view";
import {
  FOREGROUND_WAIT_MS,
  discard,
  flush,
  hold,
  listPending,
  onQueueActivity,
  retry,
  submit,
} from "./queue";
import { UNANSWERED_KEY, UNANSWERED_SENDS_LIMIT } from "@mtm/domain/offline/outcome";
import { toBusinessDay as day } from "@mtm/domain";
import { deferred } from "@/test/deferred";
import { memoryStore } from "@/test/device-storage";
import { outlast, useQueueClock } from "@/test/queue-clock";
import { settledSince } from "./settled-at";

/**
 * The entry queue, against a real IndexedDB and a stand-in server.
 *
 * `outcome.test.ts` covers what an answer means; this covers what the device
 * then does to the entries it holds — which are a day's takings until the
 * server has said, by name, that it has them.
 */

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MOTORCYCLE = "22222222-2222-4222-8222-222222222222";

let sequence = 0;

function mutationId(): string {
  sequence += 1;
  return `00000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`;
}

function expense(amount = 2500): QueuedOperation {
  return {
    kind: "expense",
    payload: {
      clientMutationId: mutationId(),
      date: day("2026-09-12"),
      category: "FUEL",
      amount,
      account: "CASH",
      motorcycleId: MOTORCYCLE,
      description: "Fuel",
      supplier: null,
    },
  };
}

async function queued(
  operation: QueuedOperation,
  extra: Partial<PendingMutation> = {},
): Promise<PendingMutation> {
  sequence += 1;
  const record: PendingMutation = {
    id: operation.payload.clientMutationId,
    kind: operation.kind,
    payload: operation.payload,
    queuedAt: sequence,
    attempts: 0,
    ...extra,
  };
  await database.pending.put(record);
  return record;
}

type Answer = (operations: QueuedOperation[]) => { status: number; body?: unknown };

/** A server that answers every batch with `answer`, and remembers what it was sent. */
function server(answer: Answer) {
  const calls: { operations: QueuedOperation[]; headers: Headers }[] = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { operations } = JSON.parse(init.body as string) as { operations: QueuedOperation[] };
    calls.push({ operations, headers: new Headers(init.headers) });
    const { status, body } = answer(operations);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

function applyAll(operations: QueuedOperation[]) {
  return {
    status: 200,
    body: {
      results: operations.map((operation) => ({
        clientMutationId: operation.payload.clientMutationId,
        status: "applied",
      })),
    },
  };
}

/** What the queue announces next, once something it sent has been answered. */
function nextActivity(): Promise<QueueActivity> {
  return new Promise((resolve) => {
    const stop = onQueueActivity((activity) => {
      stop();
      resolve(activity);
    });
  });
}

/** Whatever a send had begun is over: a drain queues behind it and finds the queue as it left it. */
async function settled(): Promise<number> {
  return (await flush()).remaining;
}

beforeEach(async () => {
  useQueueClock();
  await database.pending.clear();
  setQueueOwner(ADA);
});

afterEach(() => {
  vi.useRealTimers();
  setQueueOwner(null);
});

describe("submit", () => {
  it("keeps an entry, tagged with its owner, when the request never leaves the device", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const operation = expense();

    expect(await submit(operation)).toEqual({ status: "queued" });

    const [stored] = await database.pending.toArray();
    expect(stored).toMatchObject({ id: operation.payload.clientMutationId, ownerId: ADA });
  });

  it("keeps an entry a portal answered 200 without naming it", async () => {
    server(() => ({ status: 200, body: { welcome: "Free Wi-Fi" } }));
    expect(await submit(expense())).toEqual({ status: "queued" });
    expect(await database.pending.count()).toBe(1);
  });

  it("forgets nothing it did not have to keep: an accepted entry is not queued", async () => {
    const calls = server(applyAll);
    expect(await submit(expense())).toEqual({ status: "accepted" });
    expect(await database.pending.count()).toBe(0);
    expect(calls[0]?.headers.get(QUEUE_OWNER_HEADER)).toBe(ADA);
  });

  it("refuses on the device what the server would refuse, and neither sends nor keeps it", async () => {
    const calls = server(applyAll);

    const outcome = await submit(expense(0));

    expect(outcome).toMatchObject({ status: "rejected" });
    expect(outcome.status === "rejected" && outcome.messageKey).toMatch(/^validation\./);
    // Named by field, as the form names it: the refusal lands beside the amount.
    expect(outcome.status === "rejected" && outcome.fieldErrors).toEqual({
      amount: "validation.amountPositive",
    });
    expect(calls).toHaveLength(0);
    expect(await database.pending.count()).toBe(0);
  });

  it("keeps an entry for its owner when the session has become someone else's", async () => {
    server(() => ({ status: 409, body: { code: "CONFLICT", messageKey: OTHER_ACCOUNT_KEY } }));
    expect(await submit(expense())).toEqual({ status: "queued" });
    expect(await database.pending.toArray()).toMatchObject([{ ownerId: ADA }]);
  });

  it("writes the entry to the device before the request leaves", async () => {
    const operation = expense();
    let storedWhenSent: PendingMutation | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        storedWhenSent = await database.pending.get(operation.payload.clientMutationId);
        const { operations } = JSON.parse(init.body as string) as { operations: QueuedOperation[] };
        return new Response(JSON.stringify(applyAll(operations).body), { status: 200 });
      }),
    );

    expect(await submit(operation)).toEqual({ status: "accepted" });
    expect(storedWhenSent).toMatchObject({ id: operation.payload.clientMutationId, ownerId: ADA });
    expect(await database.pending.count()).toBe(0);
  });

  it("answers `queued` once the wait is over, and lets the entry land afterwards", async () => {
    const operation = expense();
    const answer = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => answer.promise),
    );
    const heard: QueueActivity[] = [];
    const stop = onQueueActivity((activity) => heard.push(activity));

    // A request that outlives the wait: the phone is locked, the network crawls.
    const outcome = submit(operation);
    await outlast(FOREGROUND_WAIT_MS);
    expect(await outcome).toEqual({ status: "queued" });
    expect(await database.pending.count()).toBe(1);

    const landed = nextActivity();
    answer.resolve(
      new Response(
        JSON.stringify({
          results: [{ clientMutationId: operation.payload.clientMutationId, status: "applied" }],
        }),
        { status: 200 },
      ),
    );
    await landed;
    expect(await database.pending.count()).toBe(0);
    expect(heard).toEqual([{ sent: 1, reachable: true }]);
    stop();
  });

  it("hands a refusal to the form still waiting, and takes the entry back out", async () => {
    server((operations) => ({
      status: 200,
      body: {
        results: operations.map((operation) => ({
          clientMutationId: operation.payload.clientMutationId,
          status: "rejected",
          messageKey: "validation.notInService",
          params: { number: 7 },
        })),
      },
    }));

    expect(await submit(expense())).toEqual({
      status: "rejected",
      messageKey: "validation.notInService",
      params: { number: 7 },
    });
    expect(await settled()).toBe(0);
  });

  it("keeps a refusal that arrives after the form has moved on, for the badge to show", async () => {
    const operation = expense();
    const answer = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => answer.promise),
    );

    const outcome = submit(operation);
    await outlast(FOREGROUND_WAIT_MS);
    expect(await outcome).toEqual({ status: "queued" });
    const refused = nextActivity();
    answer.resolve(
      new Response(
        JSON.stringify({
          results: [
            {
              clientMutationId: operation.payload.clientMutationId,
              status: "rejected",
              messageKey: "validation.notInService",
              params: { number: 7 },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    await refused;
    expect(await database.pending.get(operation.payload.clientMutationId)).toMatchObject({
      rejectedReasonKey: "validation.notInService",
    });
  });

  it("keeps a refusal when the form aborts its listen (screen gone)", async () => {
    const operation = expense();
    const answer = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => answer.promise),
    );
    const signal = new AbortController();

    const pending = submit(operation, { waitMs: 60_000, signal: signal.signal });
    signal.abort();
    expect(await pending).toEqual({ status: "queued" });

    const refused = nextActivity();
    answer.resolve(
      new Response(
        JSON.stringify({
          results: [
            {
              clientMutationId: operation.payload.clientMutationId,
              status: "rejected",
              messageKey: "validation.notInService",
            },
          ],
        }),
        { status: 200 },
      ),
    );

    await refused;
    expect(await database.pending.get(operation.payload.clientMutationId)).toMatchObject({
      rejectedReasonKey: "validation.notInService",
    });
  });

  it("replaces a refused entry saved again under the same id, corrected, and sends the correction", async () => {
    const operation = expense(2_500);
    await queued(operation, {
      ownerId: ADA,
      attempts: 2,
      rejectedReasonKey: "validation.notInService",
      rejectedParams: { number: 1 },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const corrected = structuredClone(operation);
    (corrected.payload as { amount: number }).amount = 3_000;

    expect(await submit(corrected)).toEqual({ status: "queued" });

    // One row, the corrected one, with nothing left of the refusal: it is sent
    // at the next drain rather than shown as refused.
    const rows = await database.pending.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ payload: { amount: 3_000 } });
    expect(rows[0]).not.toHaveProperty("rejectedReasonKey");
    const calls = server(applyAll);
    expect(await flush({ force: true })).toMatchObject({ sent: 1, remaining: 0 });
    expect(calls[0]?.operations[0]?.payload).toMatchObject({ amount: 3_000 });
  });

  it("keeps nothing for a tab that has still not said whose entries these are", async () => {
    setQueueOwner(null);
    const calls = server(applyAll);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const answer = submit(expense());
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await answer).toMatchObject({ status: "rejected" });
    expect(calls).toHaveLength(0);
    expect(await database.pending.count()).toBe(0);
  });

  it("waits for the signed-in layout to name the account, and keeps the entry for it", async () => {
    // A page loaded whole: the form is live a moment before the layout names
    // whose tab this is.
    setQueueOwner(null);
    server(applyAll);

    const answer = submit(expense());
    setQueueOwner(ADA);

    expect(await answer).toEqual({ status: "accepted" });
  });
});

describe("hold", () => {
  it("keeps a held entry on the device, unsent, and lets it be undone", async () => {
    const calls = server(applyAll);
    const operation = expense();

    const held = await hold(operation, { holdMs: 60_000 });
    if ("status" in held) throw new Error("refused");

    expect(await database.pending.get(held.id)).toMatchObject({ ownerId: ADA });
    // A drain in the meantime — the network returning, the page coming back
    // into view — leaves it where it is and says when it may go.
    const summary = await flush();
    expect(summary).toMatchObject({ sent: 0, remaining: 1, deferred: true });
    expect(summary.nextAttemptAt).toBeGreaterThan(Date.now());
    expect(calls).toHaveLength(0);

    expect(await held.undo()).toBe(true);
    expect(await held.outcome).toEqual({ status: "withdrawn" });
    expect(await database.pending.count()).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("takes an undo only while the hold is clear of a drain elsewhere: until 1.5 s past the window", async () => {
    // A tab whose own timer has not fired yet — throttled in the background —
    // judges the undo on the hold stored on the row, which every other tab's
    // drain respects until 3 s past the window.
    const calls = server(applyAll);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    const inTime = await hold(expense(), { holdMs: 60_000 });
    if ("status" in inTime) throw new Error("refused");
    vi.setSystemTime(inTime.releasesAt + 1_499);
    expect(await inTime.undo()).toBe(true);
    expect(await inTime.outcome).toEqual({ status: "withdrawn" });

    const late = await hold(expense(), { holdMs: 60_000 });
    if ("status" in late) throw new Error("refused");
    vi.setSystemTime(late.releasesAt + 1_500);
    // Too late to be sure no other tab is sending it: it goes, as if released.
    expect(await late.undo()).toBe(false);
    expect(await late.outcome).toEqual({ status: "accepted" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.operations[0]?.payload.clientMutationId).toBe(late.id);
  });

  it("sends a held entry once the window closes, and cannot undo it afterwards", async () => {
    const calls = server(applyAll);

    const held = await hold(expense(), { holdMs: 5_000 });
    if ("status" in held) throw new Error("refused");
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await held.outcome).toEqual({ status: "accepted" });
    expect(calls).toHaveLength(1);
    expect(await held.undo()).toBe(false);
    expect(await database.pending.count()).toBe(0);
  });

  it("sends at once when released early", async () => {
    const calls = server(applyAll);

    const held = await hold(expense(), { holdMs: 60_000 });
    if ("status" in held) throw new Error("refused");
    held.release();

    expect(await held.outcome).toEqual({ status: "accepted" });
    expect(calls).toHaveLength(1);
  });

  it("keeps a refusal for the badge when released by a screen that is going away", async () => {
    server((operations) => ({
      status: 200,
      body: {
        results: operations.map((operation) => ({
          clientMutationId: operation.payload.clientMutationId,
          status: "rejected",
          messageKey: "validation.notInService",
        })),
      },
    }));

    const held = await hold(expense(), { holdMs: 60_000 });
    if ("status" in held) throw new Error("refused");
    const refused = nextActivity();
    held.release({ detached: true });

    expect(await held.outcome).toEqual({ status: "queued" });
    // Nobody is left to show the refusal beside what was typed: it stays on
    // the device, marked, rather than being taken out of the queue.
    await refused;
    expect(await database.pending.get(held.id)).toMatchObject({
      rejectedReasonKey: "validation.notInService",
    });
  });

  it("keeps a refusal for the badge when the screen goes after the window has closed", async () => {
    const answer = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => answer.promise),
    );

    const held = await hold(expense(), { holdMs: 60_000, waitMs: 60_000 });
    if ("status" in held) throw new Error("refused");
    held.release();
    // The window has closed and the entry is on its way; then the screen goes.
    held.release({ detached: true });
    expect(await held.outcome).toEqual({ status: "queued" });

    const refused = nextActivity();
    answer.resolve(
      new Response(
        JSON.stringify({
          results: [
            {
              clientMutationId: held.id,
              status: "rejected",
              messageKey: "validation.notInService",
            },
          ],
        }),
        { status: 200 },
      ),
    );
    await refused;
    expect(await database.pending.get(held.id)).toMatchObject({
      rejectedReasonKey: "validation.notInService",
    });
  });

  it("leaves an entry a dead tab held for the next drain once the hold has lapsed", async () => {
    const operation = expense();
    await queued(operation, { ownerId: ADA, holdUntil: Date.now() - 1 });
    const calls = server(applyAll);

    expect(await flush()).toEqual({ sent: 1, remaining: 0, reachable: true });
    expect(calls).toHaveLength(1);
  });

  it("refuses on the device what the server would refuse, and keeps nothing", async () => {
    server(applyAll);
    expect(await hold(expense(0))).toMatchObject({ status: "rejected" });
    expect(await database.pending.count()).toBe(0);
  });

  it("leaves a held entry for its owner when the tab's account changed while it waited", async () => {
    const calls = server(applyAll);
    const held = await hold(expense());
    if ("status" in held) throw new Error("refused");

    // The phone changes hands inside the undo window.
    setQueueOwner(GRACE);
    held.release();

    expect(await held.outcome).toEqual({ status: "queued" });
    expect(calls).toHaveLength(0);
    expect(await database.pending.toArray()).toMatchObject([{ ownerId: ADA }]);
  });
});

describe("flush", () => {
  it("sends only this account's entries, never another's nor one nobody can be shown to own", async () => {
    const mine = await queued(expense(1), { ownerId: ADA });
    const legacy = await queued(expense(2));
    const theirs = await queued(expense(3), { ownerId: GRACE });
    const calls = server(applyAll);

    const summary = await flush();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.operations.map((operation) => operation.payload.clientMutationId)).toEqual([
      mine.id,
    ]);
    expect(summary).toEqual({ sent: 1, remaining: 0, reachable: true });
    // Grace's entry is still there, untouched, for when she signs back in; the
    // untagged one waits to be looked at and let go.
    expect(await database.pending.get(theirs.id)).toEqual(theirs);
    expect(await database.pending.get(legacy.id)).toEqual(legacy);
  });

  it("sends the operation alone, not the device's bookkeeping about it", async () => {
    await queued(expense(), { ownerId: ADA, attempts: 2 });
    const calls = server(applyAll);

    await flush();

    expect(Object.keys(calls[0]!.operations[0]!).sort()).toEqual(["kind", "payload"]);
    expect(calls[0]?.headers.get(QUEUE_OWNER_HEADER)).toBe(ADA);
  });

  it("forgets what landed, keeps and explains what was refused, and backs off what failed", async () => {
    const landed = await queued(expense(1), { ownerId: ADA });
    const refused = await queued(expense(2), { ownerId: ADA });
    const failed = await queued(expense(3), { ownerId: ADA });
    const unanswered = await queued(expense(4), { ownerId: ADA });
    server(() => ({
      status: 200,
      body: {
        results: [
          { clientMutationId: landed.id, status: "duplicate" },
          {
            clientMutationId: refused.id,
            status: "rejected",
            messageKey: "validation.notInService",
            params: { number: 4 },
          },
          { clientMutationId: failed.id, status: "failed" },
        ],
      },
    }));

    const before = Date.now();
    const summary = await flush();

    expect(summary).toEqual({
      sent: 1,
      remaining: 3,
      reachable: true,
      // The drain says when the entries it backed off may go, so nothing waits
      // for an event that may never come.
      nextAttemptAt: expect.any(Number),
    });
    expect(await database.pending.get(landed.id)).toBeUndefined();
    expect(await database.pending.get(refused.id)).toMatchObject({
      rejectedReasonKey: "validation.notInService",
      rejectedParams: { number: 4 },
      attempts: 0,
    });
    for (const id of [failed.id, unanswered.id]) {
      const item = await database.pending.get(id);
      expect(item?.attempts).toBe(1);
      expect(item?.nextRetryAt).toBeGreaterThan(before);
    }
  });

  it("does not send a refused entry again until somebody asks", async () => {
    const refused = await queued(expense(), {
      ownerId: ADA,
      rejectedReasonKey: "validation.notInService",
      rejectedParams: { number: 1 },
    });
    const calls = server(applyAll);

    expect(await flush()).toEqual({ sent: 0, remaining: 1, reachable: true });
    expect(calls).toHaveLength(0);

    await retry(refused.id);
    const cleared = await database.pending.get(refused.id);
    expect(cleared).not.toHaveProperty("rejectedReasonKey");
    expect(cleared).not.toHaveProperty("rejectedParams");

    expect(await flush()).toEqual({ sent: 1, remaining: 0, reachable: true });
    expect(calls).toHaveLength(1);
  });

  it("gives up on an entry the server keeps answering without naming, and shows it refused", async () => {
    const entry = await queued(expense(), { ownerId: ADA });
    // The application's own answer, naming nothing: a server that cannot read
    // the entry's id. No later send will change that.
    const calls = server(() => ({ status: 200, body: { results: [] } }));

    for (let send = 1; send < UNANSWERED_SENDS_LIMIT; send += 1) {
      await flush({ force: true });
      const kept = await database.pending.get(entry.id);
      expect(kept).toMatchObject({ unansweredSends: send, attempts: send });
      expect(kept).not.toHaveProperty("rejectedReasonKey");
    }
    await flush({ force: true });
    expect(await database.pending.get(entry.id)).toMatchObject({
      rejectedReasonKey: UNANSWERED_KEY,
      unansweredSends: UNANSWERED_SENDS_LIMIT,
    });
    expect(calls).toHaveLength(UNANSWERED_SENDS_LIMIT);

    // Kept and shown, and not sent again until somebody asks — then with the
    // whole count to go.
    await flush({ force: true });
    expect(calls).toHaveLength(UNANSWERED_SENDS_LIMIT);
    await retry(entry.id);
    expect(await database.pending.get(entry.id)).not.toHaveProperty("unansweredSends");
  });

  it("counts a lone send the server answered without naming, and nothing that was not its answer", async () => {
    const operation = expense();
    server(() => ({ status: 200, body: { results: [] } }));
    expect(await submit(operation)).toEqual({ status: "queued" });
    expect(await database.pending.get(operation.payload.clientMutationId)).toMatchObject({
      unansweredSends: 1,
    });

    // A gateway, a portal: nothing about the entry, so nothing counted.
    const other = await queued(expense(), { ownerId: ADA });
    for (const answer of [{ status: 502 }, { status: 200, body: { welcome: "Free Wi-Fi" } }]) {
      server(() => answer);
      await flush({ force: true });
    }
    const kept = await database.pending.get(other.id);
    expect(kept).toMatchObject({ attempts: 2 });
    expect(kept).not.toHaveProperty("unansweredSends");
  });

  it("removes an entry the manager chose to abandon", async () => {
    const refused = await queued(expense(), { ownerId: ADA, rejectedReasonKey: "errors.CONFLICT" });
    await discard(refused.id);
    expect(await listPending()).toEqual([]);
  });

  it("leaves an entry inside its backoff window for a later drain", async () => {
    await queued(expense(), { ownerId: ADA, attempts: 1, nextRetryAt: Date.now() + 60_000 });
    const calls = server(applyAll);

    expect(await flush()).toEqual({
      sent: 0,
      remaining: 1,
      reachable: true,
      deferred: true,
      nextAttemptAt: expect.any(Number),
    });
    expect(calls).toHaveLength(0);
  });

  it("sends an entry inside its backoff window when asked to, but never one still held for an undo", async () => {
    const backedOff = await queued(expense(1), {
      ownerId: ADA,
      attempts: 2,
      nextRetryAt: Date.now() + 60_000,
    });
    const held = await queued(expense(2), { ownerId: ADA, holdUntil: Date.now() + 60_000 });
    const theirs = await queued(expense(3), {
      ownerId: GRACE,
      attempts: 1,
      nextRetryAt: Date.now() + 60_000,
    });
    const calls = server(applyAll);

    // "Send now": the manager overrides the device's caution. The undo window
    // is a promise to him, not caution, and another account's entry is not his.
    expect(await flush({ force: true })).toMatchObject({ sent: 1, remaining: 1, reachable: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.operations.map((operation) => operation.payload.clientMutationId)).toEqual([
      backedOff.id,
    ]);
    expect(await database.pending.get(held.id)).toEqual(held);
    expect(await database.pending.get(theirs.id)).toEqual(theirs);
  });

  it("keeps a forced drain out of a session the server has turned away", async () => {
    const entry = await queued(expense(), {
      ownerId: ADA,
      attempts: 1,
      nextRetryAt: Date.now() + 60_000,
    });
    server(() => ({ status: 401, body: { code: "NON_AUTHENTICATED" } }));

    expect(await flush({ force: true })).toMatchObject({
      sent: 0,
      remaining: 1,
      blocked: "NON_AUTHENTICATED",
    });
    expect(await database.pending.get(entry.id)).toEqual(entry);
  });

  it("reports a lapsed session without slowing the entries' retries", async () => {
    const entry = await queued(expense(), { ownerId: ADA });
    server(() => ({ status: 401, body: { code: "NON_AUTHENTICATED" } }));

    expect(await flush()).toEqual({
      sent: 0,
      remaining: 1,
      reachable: true,
      blocked: "NON_AUTHENTICATED",
    });
    expect(await database.pending.get(entry.id)).toEqual(entry);
  });

  it("reports a session that is now another account's, and keeps the entries", async () => {
    const entry = await queued(expense(), { ownerId: ADA });
    server(() => ({ status: 409, body: { code: "CONFLICT", messageKey: OTHER_ACCOUNT_KEY } }));

    expect(await flush()).toMatchObject({ sent: 0, remaining: 1, blocked: "OTHER_ACCOUNT" });
    expect(await database.pending.get(entry.id)).toEqual(entry);
  });

  it("calls a portal's 200 unreachable, and a server error reachable; both back off", async () => {
    const entry = await queued(expense(), { ownerId: ADA });

    // Both say when the backoff ends: a phone that stays online and on screen
    // through a 502 has nothing else to wake its queue.
    server(() => ({ status: 200, body: "<html>Sign in to the Wi-Fi</html>" }));
    const portal = await flush();
    const afterPortal = await database.pending.get(entry.id);
    expect(portal).toEqual({
      sent: 0,
      remaining: 1,
      reachable: false,
      nextAttemptAt: afterPortal?.nextRetryAt,
    });
    expect(afterPortal?.attempts).toBe(1);
    expect(afterPortal?.nextRetryAt).toBeGreaterThan(Date.now());

    await database.pending.update(entry.id, { nextRetryAt: undefined });
    server(() => ({ status: 502 }));
    const failed = await flush();
    const afterFailure = await database.pending.get(entry.id);
    expect(failed).toEqual({
      sent: 0,
      remaining: 1,
      reachable: true,
      nextAttemptAt: afterFailure?.nextRetryAt,
    });
    expect(afterFailure?.attempts).toBe(2);
  });

  it("keeps every entry untouched when nothing answers", async () => {
    const entry = await queued(expense(), { ownerId: ADA });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      }),
    );

    expect(await flush()).toEqual({ sent: 0, remaining: 1, reachable: false });
    expect(await database.pending.get(entry.id)).toEqual(entry);
  });

  it("drains a queue longer than one batch in successive batches", async () => {
    const total = SYNC_BATCH_LIMIT + 3;
    await database.pending.bulkPut(
      Array.from({ length: total }, (_, index) => {
        const operation = expense(index + 1);
        return {
          id: operation.payload.clientMutationId,
          kind: operation.kind,
          payload: operation.payload,
          ownerId: ADA,
          queuedAt: index,
          attempts: 0,
        };
      }),
    );
    const calls = server(applyAll);

    expect(await flush()).toEqual({ sent: total, remaining: 0, reachable: true });
    expect(calls.map((call) => call.operations.length)).toEqual([SYNC_BATCH_LIMIT, 3]);
  });

  it("stops after a batch that settles nothing, rather than sending it again at once", async () => {
    await database.pending.bulkPut(
      Array.from({ length: SYNC_BATCH_LIMIT + 1 }, (_, index) => {
        const operation = expense(index + 1);
        return {
          id: operation.payload.clientMutationId,
          kind: operation.kind,
          payload: operation.payload,
          ownerId: ADA,
          queuedAt: index,
          attempts: 0,
        };
      }),
    );
    const calls = server(() => ({ status: 200, body: { results: [] } }));

    expect(await flush()).toMatchObject({ sent: 0, reachable: true });
    expect(calls).toHaveLength(1);
  });

  it("sends the entries the server abandoned the batch before reaching, in the same drain", async () => {
    await database.pending.bulkPut(
      Array.from({ length: 6 }, (_, index) => {
        const operation = expense(index + 1);
        return {
          id: operation.payload.clientMutationId,
          kind: operation.kind,
          payload: operation.payload,
          ownerId: ADA,
          queuedAt: index,
          attempts: 0,
        };
      }),
    );
    let call = 0;
    // Three that fail every time, then a tail the server gives up before
    // reaching. Without a second batch that tail waits behind the three for
    // ever: every scheduled drain wakes at their backoff and leads with them.
    const calls = server((operations) => {
      call += 1;
      return {
        status: 200,
        body: {
          results: operations.map((operation, index) => ({
            clientMutationId: operation.payload.clientMutationId,
            status: call > 1 ? "applied" : index < 3 ? "failed" : "skipped",
          })),
        },
      };
    });

    expect(await flush()).toMatchObject({ sent: 3, remaining: 3, reachable: true });
    expect(calls.map((entry) => entry.operations.length)).toEqual([6, 3]);
  });

  it("reaches the abandoned tail on a forced drain too, without the entries that failed", async () => {
    // "Send now" ignores the backoff the failures were given, so the resent
    // batch used to lead with the same three failures, and the server gave up
    // before the tail again: the manager's button never reached it.
    await database.pending.bulkPut(
      Array.from({ length: 6 }, (_, index) => {
        const operation = expense(index + 1);
        return {
          id: operation.payload.clientMutationId,
          kind: operation.kind,
          payload: operation.payload,
          ownerId: ADA,
          queuedAt: index,
          attempts: 1,
          nextRetryAt: Date.now() + 60_000,
        };
      }),
    );
    const failing = new Set<string>();
    const calls = server((operations) => ({
      status: 200,
      body: {
        results: operations.map((operation, index) => {
          const id = operation.payload.clientMutationId;
          if (calls.length === 1 && index < 3) failing.add(id);
          return {
            clientMutationId: id,
            status: failing.has(id) ? "failed" : calls.length === 1 ? "skipped" : "applied",
          };
        }),
      },
    }));

    expect(await flush({ force: true })).toMatchObject({ sent: 3, remaining: 3 });
    expect(calls.map((call) => call.operations.length)).toEqual([6, 3]);
    const resent = calls[1]!.operations.map((operation) => operation.payload.clientMutationId);
    expect(resent.some((id) => failing.has(id))).toBe(false);
  });

  it("puts no entry to the server twice in one drain, even when forced", async () => {
    await database.pending.bulkPut(
      Array.from({ length: SYNC_BATCH_LIMIT + 2 }, (_, index) => {
        const operation = expense(index + 1);
        return {
          id: operation.payload.clientMutationId,
          kind: operation.kind,
          payload: operation.payload,
          ownerId: ADA,
          queuedAt: index,
          attempts: 0,
        };
      }),
    );
    // The first of each batch fails; the rest land.
    const calls = server((operations) => ({
      status: 200,
      body: {
        results: operations.map((operation, index) => ({
          clientMutationId: operation.payload.clientMutationId,
          status: index === 0 ? "failed" : "applied",
        })),
      },
    }));

    await flush({ force: true });

    const sentIds = calls.flatMap((call) =>
      call.operations.map((operation) => operation.payload.clientMutationId),
    );
    expect(new Set(sentIds).size).toBe(sentIds.length);
    expect(calls.map((call) => call.operations.length)).toEqual([SYNC_BATCH_LIMIT, 2]);
  });

  it("stops between batches when the tab's account changes, leaving the rest for its owner", async () => {
    await database.pending.bulkPut(
      Array.from({ length: SYNC_BATCH_LIMIT + 3 }, (_, index) => {
        const operation = expense(index + 1);
        return {
          id: operation.payload.clientMutationId,
          kind: operation.kind,
          payload: operation.payload,
          ownerId: ADA,
          queuedAt: index,
          attempts: 0,
        };
      }),
    );
    // The phone changes hands while the first batch is on its way.
    const calls = server((operations) => {
      setQueueOwner(GRACE);
      return applyAll(operations);
    });

    expect(await flush()).toMatchObject({ sent: SYNC_BATCH_LIMIT, remaining: 0 });
    expect(calls).toHaveLength(1);
    expect((await database.pending.toArray()).filter((row) => row.ownerId === ADA)).toHaveLength(3);
  });

  it.each(["sync.mutationReused", "errors.CONFLICT"])(
    "keeps an entry the server refused as %s, shows it refused, and does not send it again",
    async (messageKey) => {
      const item = await queued(expense(), { ownerId: ADA });
      server((operations) => ({
        status: 200,
        body: {
          results: operations.map((operation) => ({
            clientMutationId: operation.payload.clientMutationId,
            status: "rejected",
            messageKey,
          })),
        },
      }));

      expect(await flush()).toMatchObject({ sent: 0, remaining: 1 });
      const stored = await database.pending.get(item.id);
      expect(stored).toMatchObject({ rejectedReasonKey: messageKey });
      expect(entryRow(stored!)).toMatchObject({ state: "refused", reasonKey: messageKey });

      const calls = server(applyAll);
      await flush({ force: true });
      expect(calls).toHaveLength(0);
    },
  );

  it("never sends the same entries twice when two drains start together", async () => {
    await queued(expense(), { ownerId: ADA });
    await queued(expense(), { ownerId: ADA });
    const calls = server(applyAll);

    const [first, second] = await Promise.all([flush(), flush()]);

    expect(calls).toHaveLength(1);
    expect(first).toEqual({ sent: 2, remaining: 0, reachable: true });
    expect(second).toEqual({ sent: 0, remaining: 0, reachable: true });
  });
});

describe("an entry the server has taken", () => {
  /**
   * What the device had written down about a settled entry at the moment each
   * removal from the queue began: a page being left can be torn down between
   * the removal and whatever follows it.
   */
  function watchRemovals(): boolean[] {
    const store = memoryStore();
    vi.stubGlobal("localStorage", store);
    const saidBeforeRemoving: boolean[] = [];
    const one = database.pending.delete.bind(database.pending);
    vi.spyOn(database.pending, "delete").mockImplementation((key) => {
      saidBeforeRemoving.push(settledSince(1, store));
      return one(key);
    });
    const several = database.pending.bulkDelete.bind(database.pending);
    vi.spyOn(database.pending, "bulkDelete").mockImplementation((keys) => {
      saidBeforeRemoving.push(settledSince(1, store));
      return several(keys);
    });
    return saidBeforeRemoving;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is written down as settled before a drain takes it off the device", async () => {
    // The next page reads the server once more when the device says an entry
    // settled since it was asked for (`settled-at.ts`). Said after the
    // removal, a page torn down in between leaves the entry in neither place.
    const saidBeforeRemoving = watchRemovals();
    await queued(expense(), { ownerId: ADA });
    server(applyAll);

    expect((await flush()).sent).toBe(1);

    expect(saidBeforeRemoving).toEqual([true]);
    expect(await database.pending.count()).toBe(0);
  });

  it("is written down as settled before a lone send takes it off the device", async () => {
    const saidBeforeRemoving = watchRemovals();
    server(applyAll);

    expect(await submit(expense())).toEqual({ status: "accepted" });

    expect(saidBeforeRemoving).toEqual([true]);
    expect(await database.pending.count()).toBe(0);
  });

  it("says nothing of an entry the server did not take", async () => {
    const store = memoryStore();
    vi.stubGlobal("localStorage", store);
    await queued(expense(), { ownerId: ADA });
    server(() => ({ status: 503 }));

    expect((await flush()).sent).toBe(0);

    expect(settledSince(1, store)).toBe(false);
    expect(await database.pending.count()).toBe(1);
  });
});

describe("takings with a retention", () => {
  const DEBT = "44444444-4444-4444-8444-444444444444";

  function retained(amount = 6_000, type: "FULL_DAY" | "NONE" = "FULL_DAY"): QueuedOperation {
    return {
      kind: "revenue_with_retention",
      payload: {
        clientMutationId: mutationId(),
        motorcycleId: MOTORCYCLE,
        date: day("2026-09-12"),
        amount,
        type,
        reason: type === "NONE" ? "RAIN" : null,
        note: null,
        retention: { debtId: DEBT, amount: 2_000, account: "CASH" },
      },
    };
  }

  it("is kept whole on the device while nothing answers, and sent whole once something does", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const operation = retained();
    expect(await submit(operation)).toEqual({ status: "queued" });
    expect(await database.pending.get(operation.payload.clientMutationId)).toMatchObject({
      kind: "revenue_with_retention",
      payload: { amount: 6_000, retention: { debtId: DEBT, amount: 2_000, account: "CASH" } },
    });

    const calls = server(applyAll);
    expect(await flush()).toMatchObject({ sent: 1, remaining: 0 });
    // The retention travels with the takings, its account with it: a drain
    // that dropped either would have the server record half the operation, or
    // the whole of it into the wrong account.
    expect(calls[0]?.operations).toEqual([
      expect.objectContaining({
        kind: "revenue_with_retention",
        payload: expect.objectContaining({
          retention: { debtId: DEBT, amount: 2_000, account: "CASH" },
        }),
      }),
    ]);
    expect(await database.pending.count()).toBe(0);
  });

  it("keeps a refusal with what is still owed, sends it no more, and is gone once discarded", async () => {
    const entry = await queued(retained(), { ownerId: ADA });
    const calls = server(() => ({
      status: 200,
      body: {
        results: [
          {
            clientMutationId: entry.id,
            status: "rejected",
            messageKey: "retention.exceedsOutstanding",
            params: { outstanding: 1_500 },
          },
        ],
      },
    }));

    await flush();
    const refused = await database.pending.get(entry.id);
    expect(refused).toMatchObject({
      rejectedReasonKey: "retention.exceedsOutstanding",
      rejectedParams: { outstanding: 1_500 },
    });
    expect(entryRow(refused!, Date.now())).toMatchObject({
      state: "refused",
      reasonKey: "retention.exceedsOutstanding",
    });

    await flush();
    expect(calls).toHaveLength(1);

    await discard(entry.id);
    expect(await listPending()).toEqual([]);
  });

  it("refuses on the device a retention on a day without takings, and keeps nothing", async () => {
    const calls = server(applyAll);
    expect(await submit(retained(0, "NONE"))).toMatchObject({
      status: "rejected",
      messageKey: "retention.needsTakings",
    });
    expect(calls).toHaveLength(0);
    expect(await database.pending.count()).toBe(0);
  });
});
