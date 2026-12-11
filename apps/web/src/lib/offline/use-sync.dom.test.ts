import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { setQueueOwner } from "@mtm/domain/offline/owner";
import type { QueuedOperation } from "@mtm/domain/validation";
import { deferred } from "@/test/deferred";
import { renderHook } from "@/test/render";
import { database, type PendingMutation } from "./db";
import type * as QueueModule from "./queue";
import { preloadValidation, submit } from "./queue";
import { useSync } from "./use-sync";

/**
 * The manager's drain loop, mounted: when it drains, what it tells the page,
 * and what the badge is given to show. What each drain decides is proven in
 * `queue.test.ts`; this is the "when" around it.
 */

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// The rest of the queue as it is; only the fetch of the schemas is watched.
vi.mock("./queue", async (importOriginal) => ({
  ...(await importOriginal<typeof QueueModule>()),
  preloadValidation: vi.fn(),
}));

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let sequence = 0;

function expense(amount = 2_500): QueuedOperation {
  sequence += 1;
  return {
    kind: "expense",
    payload: {
      clientMutationId: `00000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`,
      date: toBusinessDay("2026-09-12"),
      category: "FUEL",
      amount,
      account: "CASH",
      motorcycleId: null,
      description: `Fuel ${sequence}`,
      supplier: null,
    },
  };
}

async function queued(ownerId: string | undefined, extra: Partial<PendingMutation> = {}) {
  const operation = expense();
  const record: PendingMutation = {
    id: operation.payload.clientMutationId,
    kind: operation.kind,
    payload: operation.payload,
    ...(ownerId ? { ownerId } : {}),
    queuedAt: sequence,
    attempts: 0,
    ...extra,
  };
  await database.pending.put(record);
  return record;
}

type Answer = (ids: string[]) => Response | Promise<Response>;

/** `/api/sync`, answering each batch with `answer`; every batch sent is counted. */
function server(answer: Answer) {
  const batches: string[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const { operations } = JSON.parse(init.body as string) as {
        operations: { payload: { clientMutationId: string } }[];
      };
      const ids = operations.map((operation) => operation.payload.clientMutationId);
      batches.push(ids);
      return answer(ids);
    }),
  );
  return batches;
}

const applied: Answer = (ids) =>
  Response.json({ results: ids.map((id) => ({ clientMutationId: id, status: "applied" })) });

function online(value: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

beforeEach(async () => {
  // Nothing settled by an earlier test reads as landed while this page loaded.
  localStorage.clear();
  await database.pending.clear();
  await database.pendingAttachments.clear();
  router.refresh.mockReset();
  vi.mocked(preloadValidation).mockClear();
  online(true);
  // `QueueOwner` names the account before the badge's first drain.
  setQueueOwner(ADA);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setQueueOwner(null);
});

describe("useSync", () => {
  it("sends what waited on the device when the page mounts, and reads the server again", async () => {
    await queued(ADA);
    const batches = server(applied);

    const { result } = await renderHook(({ owner }) => useSync(owner), { owner: ADA });

    await vi.waitFor(() => expect(result.current.justSettled).toBe(true));
    expect(batches).toHaveLength(1);
    expect(router.refresh).toHaveBeenCalled();
    await vi.waitFor(() => expect(result.current.pending).toBe(0));
  });

  it("counts and lists this account's items, and shows the ones nobody owns to be let go", async () => {
    online(false);
    const mine = await queued(ADA);
    await queued(GRACE);
    const ownerless = await queued(undefined);
    const refused = await queued(ADA, { rejectedReasonKey: "validation.notInService" });

    const { result } = await renderHook(({ owner }) => useSync(owner), { owner: ADA });

    await vi.waitFor(() => expect(result.current.pending).toBe(2));
    expect(result.current.pendingItems.map((item) => item.id)).toEqual([mine.id]);
    expect(result.current.refused).toEqual([
      expect.objectContaining({
        id: refused.id,
        reasonKey: "validation.notInService",
        retryable: true,
      }),
      expect.objectContaining({
        id: ownerless.id,
        reasonKey: "sync.ownerUnknown",
        retryable: false,
      }),
    ]);
  });

  it("hears an entry a form stopped waiting for, when it lands", async () => {
    online(false);
    const { result } = await renderHook(({ owner }) => useSync(owner), { owner: ADA });
    online(true);
    const answer = deferred<Response>();
    server(() => answer.promise);

    // A slow network: the form moves on after its wait, the request carries on.
    const operation = expense();
    expect(await submit(operation, { waitMs: 10 })).toEqual({ status: "queued" });
    expect(router.refresh).not.toHaveBeenCalled();

    await act(async () => answer.resolve(await applied([operation.payload.clientMutationId])));
    await vi.waitFor(() => expect(result.current.justSettled).toBe(true));
    expect(router.refresh).toHaveBeenCalled();
  });

  it("wakes when a backoff ends, with nothing in the browser to announce it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await queued(ADA);
    let answer: Answer = () => new Response(null, { status: 502 });
    const batches = server((ids) => answer(ids));

    const { result } = await renderHook(({ owner }) => useSync(owner), { owner: ADA });
    await vi.waitFor(() => expect(batches).toHaveLength(1));
    await vi.waitFor(() => expect(result.current.isFlushing).toBe(false));

    // The server is back, and the phone stays online and on screen.
    answer = applied;
    await act(() => vi.advanceTimersByTimeAsync(2_100));
    await vi.waitFor(() => expect(batches).toHaveLength(2));
    await vi.waitFor(() => expect(result.current.pending).toBe(0));
  });

  it("reads the server again when another tab has sent an entry", async () => {
    server(applied);
    await renderHook(({ owner }) => useSync(owner), { owner: ADA });
    router.refresh.mockReset();

    await act(async () => {
      // `StorageEvent`'s init-dict form is what the browser implements; the
      // constructor CodeQL knows takes only the type, so the init would look
      // superfluous (js/superfluous-trailing-arguments). An assigned `Event`
      // carries the same fields the listener reads.
      window.dispatchEvent(
        Object.assign(new Event("storage"), {
          key: "mtm.offline.settledAt",
          newValue: String(Date.now()),
        }),
      );
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("fetches the schemas ahead of need only while something waits to be sent", async () => {
    // Zod is the heaviest thing a page could load, and a page with nothing
    // queued does not need it: the first save fetches it.
    server(applied);
    const empty = await renderHook(({ owner }) => useSync(owner), { owner: ADA });
    await vi.waitFor(() => expect(empty.result.current.isFlushing).toBe(false));
    expect(preloadValidation).not.toHaveBeenCalled();
    await empty.unmount();

    online(false);
    await queued(ADA);
    const waiting = await renderHook(({ owner }) => useSync(owner), { owner: ADA });
    await vi.waitFor(() => expect(waiting.result.current.pending).toBe(1));
    // With no network there is nothing to fetch it with.
    expect(preloadValidation).not.toHaveBeenCalled();
    await waiting.unmount();

    online(true);
    server(() => new Response(null, { status: 503 }));
    await renderHook(({ owner }) => useSync(owner), { owner: ADA });
    await vi.waitFor(() => expect(preloadValidation).toHaveBeenCalled());
  });

  it("reports a session the server turned away, and sends no photograph behind it", async () => {
    await queued(ADA);
    server(() => Response.json({ code: "NON_AUTHENTICATED" }, { status: 401 }));

    const { result } = await renderHook(({ owner }) => useSync(owner), { owner: ADA });

    await vi.waitFor(() => expect(result.current.blocked).toBe("NON_AUTHENTICATED"));
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(result.current.pending).toBe(1);
  });
});
