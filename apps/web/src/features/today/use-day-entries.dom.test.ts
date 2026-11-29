import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type DayEntry, toBusinessDay } from "@mtm/domain";
import type { SubmitOutcome } from "@mtm/domain/offline/outcome";
import type { PendingMutation } from "@/lib/offline/db";
import type { HeldEntry } from "@/lib/offline/queue";
import { deferred } from "@/test/deferred";
import { renderHook } from "@/test/render";
import type { DayRow } from "./day-row";
import { useDayEntries } from "./use-day-entries";

/**
 * The day's cards, as a state machine: recorded, held for an undo, sending,
 * on the device, open. Four sources feed it — the server's row, the device's
 * queue read live, what this screen is sending and the entry inside its undo
 * window — and a manager who cannot tell "recorded" from "on this device"
 * records the same day twice. The queue itself is proven in `queue.test.ts`;
 * this is what the card makes of what it answers.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const queue = vi.hoisted(() => ({ hold: vi.fn(), submit: vi.fn() }));
vi.mock("@/lib/offline/queue", () => queue);

/** The device's queue, as the one live query would answer it. */
const device = vi.hoisted(() => {
  let snapshot: { entries: unknown[]; photos: unknown[] } = { entries: [], photos: [] };
  const listeners = new Set<() => void>();
  return {
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hold(...entries: unknown[]) {
      snapshot = { entries, photos: [] };
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("@/lib/offline/use-device-queue", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useDeviceQueue: () => useSyncExternalStore(device.subscribe, device.read, device.read),
  };
});

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DAY = toBusinessDay("2026-09-21");
const MOTO_7 = "77777777-7777-4777-8777-777777777777";
const MOTO_8 = "88888888-8888-4888-8888-888888888888";

const row = (
  motorcycleId: string,
  number: number,
  recorded: DayRow["recorded"] = null,
): DayRow => ({
  motorcycleId,
  number,
  make: "Boxer",
  status: "ACTIVE",
  dailyTarget: 6_000,
  owed: { kind: "DUE" },
  driver: { name: "Lise Meitner" },
  recorded,
  repaidApart: 0,
  advances: [],
  uninsured: false,
  uncoveredRider: false,
});
const OPEN = row(MOTO_7, 7);
const RECORDED = row(MOTO_8, 8, {
  id: "r",
  amount: 6_000,
  type: "FULL_DAY",
  reason: null,
  note: null,
  createdBy: null,
  retention: null,
  maintenanceShare: 1_000,
});
const FULL: DayEntry = { amount: 6_000, type: "FULL_DAY", reason: null, note: null };
const SHORT: DayEntry = { amount: 3_000, type: "HALF_DAY", reason: "RAIN", note: null };

/** The queued record the device keeps for the operation the card handed over. */
function onDevice(
  call: { mock: { calls: unknown[][] } },
  extra: Partial<PendingMutation> = {},
): PendingMutation {
  const operation = call.mock.calls.at(-1)?.[0] as Pick<PendingMutation, "kind" | "payload">;
  return {
    id: (operation.payload as { clientMutationId: string }).clientMutationId,
    kind: operation.kind,
    payload: operation.payload,
    ownerId: ADA,
    queuedAt: 1,
    attempts: 0,
    ...extra,
  };
}

/** An entry held for its undo window, whose fate the test decides. */
function heldEntry(taken = true) {
  const outcome = deferred<SubmitOutcome | { readonly status: "withdrawn" }>();
  const handle: HeldEntry = {
    id: "held",
    releasesAt: Date.now() + 5_000,
    outcome: outcome.promise,
    undo: vi.fn(async () => taken),
    release: vi.fn(),
  };
  return { handle, settle: outcome.resolve };
}

async function mount() {
  const view = await renderHook(() => useDayEntries(DAY, ADA, [OPEN, RECORDED]), undefined);
  return {
    cards: () => view.result.current,
    state: (motorcycleId: string) => view.result.current.states.get(motorcycleId),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  device.hold();
});

describe("the day's cards", () => {
  it("read the server's row as recorded, and a card nobody touched as open", async () => {
    const { state } = await mount();
    expect(state(MOTO_8)).toEqual({ kind: "recorded", entry: FULL });
    expect(state(MOTO_7)).toEqual({ kind: "open", refusal: null });
  });

  it("hold a one-tap entry for its undo, and a taken-back entry leaves the card open", async () => {
    const { handle, settle } = heldEntry();
    queue.hold.mockResolvedValue(handle);
    const { cards, state } = await mount();

    await act(async () => {
      expect(await cards().record(OPEN, FULL, "tap")).toBe(true);
    });
    expect(state(MOTO_7)).toEqual({ kind: "sending", entry: FULL });
    expect(cards().undoable).toEqual({
      motorcycleId: MOTO_7,
      number: 7,
      releasesAt: handle.releasesAt,
    });

    // On the device and inside its window: held, whatever this screen thinks.
    const kept = onDevice(queue.hold, { holdUntil: Date.now() + 5_000 });
    await act(async () => device.hold(kept));
    expect(state(MOTO_7)).toEqual({ kind: "held", entry: FULL });

    await act(async () => {
      expect(await cards().undo(MOTO_7)).toBe(true);
    });
    // Gone from the queue because it was undone, not because it went up.
    await act(async () => device.hold());
    await act(async () => settle({ status: "withdrawn" }));
    expect(state(MOTO_7)).toEqual({ kind: "open", refusal: null });
    expect(cards().undoable).toBeNull();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("read a held entry the server took as recorded, and bring the page up to date", async () => {
    const { handle, settle } = heldEntry();
    queue.hold.mockResolvedValue(handle);
    const { cards, state } = await mount();

    await act(async () => {
      await cards().record(OPEN, FULL, "tap");
    });
    await act(async () => settle({ status: "accepted" }));
    expect(state(MOTO_7)).toEqual({ kind: "recorded", entry: FULL });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("send a typed entry at once, and hand a refusal back to the open card", async () => {
    queue.submit.mockResolvedValue({
      status: "rejected",
      messageKey: "validation.shortfallNeedsReason",
      params: { target: 6_000 },
    });
    const { cards, state } = await mount();

    await act(async () => {
      expect(await cards().record(OPEN, SHORT, "amount")).toBe(false);
    });
    expect(queue.hold).not.toHaveBeenCalled();
    expect(state(MOTO_7)).toEqual({
      kind: "open",
      refusal: { key: "validation.shortfallNeedsReason", params: { target: 6_000 } },
    });
  });

  it("read an entry kept on the device as such, then as recorded once it has gone up", async () => {
    queue.submit.mockResolvedValue({ status: "queued" });
    const { cards, state } = await mount();

    await act(async () => {
      expect(await cards().record(OPEN, SHORT, "amount")).toBe(true);
    });
    await act(async () => device.hold(onDevice(queue.submit)));
    expect(state(MOTO_7)).toEqual({ kind: "onDevice", entry: SHORT });

    // It left the queue neither refused nor undone: it went up.
    await act(async () => device.hold());
    expect(state(MOTO_7)).toEqual({ kind: "recorded", entry: SHORT });
  });

  it("open a card on a refusal read back off the queue", async () => {
    queue.submit.mockResolvedValue({ status: "queued" });
    const { cards, state } = await mount();
    await act(async () => {
      await cards().record(OPEN, SHORT, "amount");
    });
    await act(async () =>
      device.hold(onDevice(queue.submit, { rejectedReasonKey: "errors.CONFLICT" })),
    );
    expect(state(MOTO_7)).toEqual({ kind: "open", refusal: { key: "errors.CONFLICT" } });
  });

  it("never read a tap the device's own database refused as recorded", async () => {
    queue.hold.mockRejectedValue(new Error("QuotaExceededError"));
    const { cards, state } = await mount();

    await act(async () => {
      expect(await cards().record(OPEN, FULL, "tap")).toBe(false);
    });
    expect(state(MOTO_7)).toEqual({ kind: "open", refusal: { key: "errors.INTERNAL" } });
    expect(cards().undoable).toBeNull();
  });
});
