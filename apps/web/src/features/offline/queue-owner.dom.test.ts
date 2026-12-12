import { Fragment, act, createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { queueOwner, setQueueOwner } from "@mtm/domain/offline/owner";
import { database } from "@/lib/offline/db";
import {
  ensurePersistentStorage,
  resetStorageDurabilityForTests,
  storageDurability,
} from "@/lib/offline/storage-persistence";
import { render } from "@/test/render";
import { QueueOwner } from "./queue-owner";

/**
 * The component that says whose queue this tab works for, and drains a
 * partner's photographs — the one account type with no sync badge to do it.
 */

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EXPENSE = "33333333-3333-4333-8333-333333333333";

function online(value: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

/** The application's side of a photograph's upload; every ticket asked for is counted. */
function server(ticket: () => Response) {
  const tickets = vi.fn(ticket);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "PUT") return new Response(null, { status: 200 });
      const body = JSON.parse(init.body as string) as { intent: string };
      if (body.intent === "ticket") return tickets();
      return new Response(JSON.stringify({ attachment: { id: "x" } }), { status: 200 });
    }),
  );
  return tickets;
}

const ticket = () =>
  new Response(
    JSON.stringify({ key: "2026-09/receipt.jpg", url: "https://store/put", expiresInSeconds: 900 }),
    { status: 200 },
  );

async function photographWaiting() {
  await database.pendingAttachments.put({
    id: "00000000-0000-4000-8000-000000000001",
    blob: new Blob(["jpeg"], { type: "image/jpeg" }),
    contentType: "image/jpeg",
    fileName: null,
    subject: { contributionId: EXPENSE },
    day: toBusinessDay("2026-09-12"),
    ownerId: ADA,
    queuedAt: 1,
    attempts: 0,
    sizeBytes: 4,
  });
}

beforeEach(async () => {
  setQueueOwner(null);
  resetStorageDurabilityForTests();
  online(true);
  await database.pendingAttachments.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStorageDurabilityForTests();
});

describe("QueueOwner", () => {
  it("asks the browser once to keep the on-device queue through storage pressure", async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal("navigator", {
      ...navigator,
      onLine: true,
      storage: { persist, persisted: vi.fn(async () => false) },
    });

    await render(createElement(QueueOwner, { ownerId: ADA, role: "MANAGER" }));
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    expect(storageDurability()).toBe("persistent");

    // A second mount must not ask again in the same page lifetime.
    await render(createElement(QueueOwner, { ownerId: ADA, role: "PARTNER" }));
    expect(persist).toHaveBeenCalledTimes(1);
    // The helper itself stays latched even when called directly.
    await ensurePersistentStorage();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("names the account before any other component's effects, wherever it sits in the page", async () => {
    // The sync badge's first drain is an ordinary effect in a component that
    // may come before this one; it must already find the account named.
    const seen = vi.fn();
    function FirstDrain() {
      useEffect(() => seen(queueOwner()), []);
      return null;
    }

    await render(
      createElement(
        Fragment,
        null,
        createElement(FirstDrain),
        createElement(QueueOwner, { ownerId: ADA, role: "MANAGER" }),
      ),
    );

    expect(seen).toHaveBeenCalledWith(ADA);
  });

  it("drains a partner's photographs when the page mounts and when the network returns", async () => {
    await photographWaiting();
    const tickets = server(ticket);

    await render(createElement(QueueOwner, { ownerId: ADA, role: "PARTNER" }));
    await vi.waitFor(async () => expect(await database.pendingAttachments.count()).toBe(0));
    expect(tickets).toHaveBeenCalledTimes(1);

    await photographWaiting();
    await act(async () => void window.dispatchEvent(new Event("online")));
    await vi.waitFor(async () => expect(await database.pendingAttachments.count()).toBe(0));
    expect(tickets).toHaveBeenCalledTimes(2);
  });

  it("leaves a manager's photographs to the sync badge, which drains both queues", async () => {
    await photographWaiting();
    const tickets = server(ticket);

    await render(createElement(QueueOwner, { ownerId: ADA, role: "MANAGER" }));
    await act(async () => void window.dispatchEvent(new Event("online")));

    expect(tickets).not.toHaveBeenCalled();
    expect(await database.pendingAttachments.count()).toBe(1);
  });

  it("wakes when a partner's photograph's backoff ends, with nothing else to announce it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await photographWaiting();
    let answer = () => new Response(null, { status: 503 });
    const tickets = server(() => answer());

    await render(createElement(QueueOwner, { ownerId: ADA, role: "PARTNER" }));
    await vi.waitFor(() => expect(tickets).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () =>
      expect((await database.pendingAttachments.toArray())[0]?.nextRetryAt).toBeDefined(),
    );

    // The server is back; nothing on the page says so. The backoff's end does.
    answer = ticket;
    await act(() => vi.advanceTimersByTimeAsync(2_100));
    await vi.waitFor(() => expect(tickets).toHaveBeenCalledTimes(2));
  });
});
