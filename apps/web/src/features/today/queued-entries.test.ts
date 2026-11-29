import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import type { PendingMutation } from "@/lib/offline/db";
import { NO_DEVICE_QUEUE, entryRow } from "@/lib/offline/queue-view";
import { NO_QUEUE, queuedEntriesOf } from "./queued-entries";

/**
 * The day's cards read what the device still holds for them from the same
 * rows the sync badge lists: an entry held for an undo, one waiting, one the
 * server refused — this account's, for this day, and nothing else.
 */

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MOTO_7 = "77777777-7777-4777-8777-777777777777";
const MOTO_8 = "88888888-8888-4888-8888-888888888888";
const DAY = toBusinessDay("2026-09-21");
const NOW = 1_000_000;

function takings(
  id: string,
  motorcycleId: string,
  extra: Partial<PendingMutation> = {},
  date: string = DAY,
): PendingMutation {
  return {
    id,
    kind: "revenue",
    payload: {
      clientMutationId: id,
      motorcycleId,
      date,
      amount: 3_000,
      type: "HALF_DAY",
      reason: "RAIN",
      note: null,
    },
    ownerId: ADA,
    queuedAt: 1,
    attempts: 0,
    ...extra,
  } as PendingMutation;
}

const device = (...entries: PendingMutation[]) => ({ entries, photos: [] });

describe("queuedEntriesOf", () => {
  it("is nothing, the same nothing every time, while the device holds nothing for the day", () => {
    expect(queuedEntriesOf(NO_DEVICE_QUEUE, DAY, ADA, NOW)).toBe(NO_QUEUE);
    expect(queuedEntriesOf(device(takings("a", MOTO_7, {}, "2026-09-20")), DAY, ADA, NOW)).toBe(
      NO_QUEUE,
    );
  });

  it("gives each motorcycle its entry, held while the undo window is open", () => {
    const held = takings("a", MOTO_7, { holdUntil: NOW + 5_000 });
    const waiting = takings("b", MOTO_8);
    expect(queuedEntriesOf(device(held, waiting), DAY, ADA, NOW)).toEqual({
      [MOTO_7]: {
        id: "a",
        amount: 3_000,
        type: "HALF_DAY",
        reason: "RAIN",
        note: null,
        held: true,
        refusal: null,
      },
      [MOTO_8]: expect.objectContaining({ id: "b", held: false, refusal: null }),
    });
    // The same verdict the badge's row gives.
    expect(entryRow(held, NOW).state).toBe("held");
    expect(queuedEntriesOf(device(held), DAY, ADA, NOW + 5_000)[MOTO_7]?.held).toBe(false);
  });

  it("hands a refusal back to the card with its arguments", () => {
    const refused = takings("a", MOTO_7, {
      rejectedReasonKey: "validation.shortfallNeedsReason",
      rejectedParams: { target: 6_000 },
    });
    expect(queuedEntriesOf(device(refused), DAY, ADA, NOW)[MOTO_7]?.refusal).toEqual({
      key: "validation.shortfallNeedsReason",
      params: { target: 6_000 },
    });
  });

  it("reads takings with a retention as the day's takings, the retention carried", () => {
    const retention = { debtId: GRACE, amount: 2_000, account: "MAINTENANCE_FUND" as const };
    const base = takings("a", MOTO_7);
    const retained = {
      ...base,
      kind: "revenue_with_retention",
      payload: { ...(base.payload as object), retention },
    } as PendingMutation;
    expect(queuedEntriesOf(device(retained), DAY, ADA, NOW)[MOTO_7]).toMatchObject({
      id: "a",
      amount: 3_000,
      retention,
      refusal: null,
    });
  });

  it("reads a retention queued before the account travelled with it as one into the cash box", () => {
    const base = takings("a", MOTO_7);
    const retained = {
      ...base,
      kind: "revenue_with_retention",
      payload: { ...(base.payload as object), retention: { debtId: GRACE, amount: 2_000 } },
    } as PendingMutation;
    expect(queuedEntriesOf(device(retained), DAY, ADA, NOW)[MOTO_7]?.retention).toEqual({
      debtId: GRACE,
      amount: 2_000,
      account: "CASH",
    });
  });

  it("keeps another account's entries, and entries of another kind, off this account's cards", () => {
    const expense = { ...takings("c", MOTO_8), kind: "expense" } as PendingMutation;
    expect(
      queuedEntriesOf(device(takings("a", MOTO_7, { ownerId: GRACE }), expense), DAY, ADA, NOW),
    ).toBe(NO_QUEUE);
  });
});
