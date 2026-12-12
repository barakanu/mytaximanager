import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import type { PendingMutation } from "./db";
import { type DeviceQueue, type PendingPhoto, entryRow, photoRow, queueViewOf } from "./queue-view";

/**
 * What every queue screen shows for a device record. The manager must
 * recognise the same entry on the badge, under a list and beside its record,
 * and must never see another account's entry — nor lose sight of one nobody
 * owns.
 */

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = 1_000_000;

function entry(id: string, extra: Partial<PendingMutation> = {}): PendingMutation {
  return {
    id,
    kind: "expense",
    payload: {
      clientMutationId: id,
      date: "2026-09-12",
      category: "FUEL",
      amount: 2_500,
      account: "CASH",
      description: "Fuel at the pump",
    },
    queuedAt: 1,
    attempts: 0,
    ...extra,
  } as PendingMutation;
}

function photo(id: string, extra: Partial<PendingPhoto> = {}): PendingPhoto {
  return {
    id,
    subject: { expenseId: "e" },
    contentType: "image/jpeg",
    sizeBytes: 4,
    day: "2026-09-12",
    queuedAt: 1,
    refused: false,
    ...extra,
  };
}

describe("entryRow", () => {
  it("names an entry as it was typed: kind, amount, day and the words with it", () => {
    expect(entryRow(entry("a"), NOW)).toEqual({
      id: "a",
      source: "entry",
      kind: "expense",
      labelKey: "ledgerKind.EXPENSE",
      amount: 2_500,
      day: toBusinessDay("2026-09-12"),
      detail: "Fuel at the pump",
      state: "waiting",
      nextAttemptAt: null,
    });
  });

  it("says what holds it back: an undo window, then a backoff", () => {
    expect(entryRow(entry("a", { holdUntil: NOW + 5_000 }), NOW)).toMatchObject({
      state: "held",
      nextAttemptAt: NOW + 5_000,
    });
    expect(entryRow(entry("a", { nextRetryAt: NOW + 8_000 }), NOW)).toMatchObject({
      state: "waiting",
      nextAttemptAt: NOW + 8_000,
    });
  });

  it("carries a refusal's reason and the arguments its message needs", () => {
    const refused = entry("a", {
      rejectedReasonKey: "validation.notInService",
      rejectedParams: { number: 4 },
    });
    expect(entryRow(refused, NOW)).toMatchObject({
      state: "refused",
      reasonKey: "validation.notInService",
      reasonParams: { number: 4 },
      retryable: true,
    });
  });
});

describe("photoRow", () => {
  it("names a photograph by what it is, never by its type", () => {
    expect(photoRow(photo("p", { nextAttemptAt: NOW }))).toMatchObject({
      source: "attachment",
      labelKey: "attachment.photo",
      amount: null,
      state: "waiting",
      nextAttemptAt: NOW,
    });
  });

  it("shows a refused one with its reason, or a generic one when the device kept none", () => {
    expect(photoRow(photo("p", { refused: true, reasonKey: "attachment.tooLarge" }))).toMatchObject(
      {
        state: "refused",
        reasonKey: "attachment.tooLarge",
      },
    );
    expect(photoRow(photo("p", { refused: true }))).toMatchObject({
      state: "refused",
      reasonKey: "errors.INTERNAL",
    });
  });
});

describe("queueViewOf", () => {
  it("counts and lists one account's items, never another's, and lists the ownerless to be let go", () => {
    const device: DeviceQueue = {
      entries: [
        entry("mine", { ownerId: ADA }),
        entry("refused", { ownerId: ADA, rejectedReasonKey: "errors.CONFLICT" }),
        entry("theirs", { ownerId: GRACE }),
        entry("nobody's"),
      ],
      photos: [
        photo("my photo", { ownerId: ADA }),
        photo("their photo", { ownerId: GRACE, refused: true }),
        photo("nobody's photo"),
      ],
    };

    const view = queueViewOf(device, ADA, NOW);

    expect(view.pending).toBe(3);
    expect(view.pendingItems.map((item) => item.id)).toEqual(["mine", "my photo"]);
    expect(view.refused.map((item) => [item.id, item.reasonKey, item.retryable])).toEqual([
      ["refused", "errors.CONFLICT", true],
      // Sending these would send them under whoever is signed in.
      ["nobody's", "sync.ownerUnknown", false],
      ["nobody's photo", "sync.ownerUnknown", false],
    ]);
  });

  it("is empty for an account with nothing on the device", () => {
    expect(
      queueViewOf({ entries: [entry("theirs", { ownerId: GRACE })], photos: [] }, ADA),
    ).toEqual({ pending: 0, pendingItems: [], refused: [] });
  });
});
