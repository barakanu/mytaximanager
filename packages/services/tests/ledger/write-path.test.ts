import { beforeEach, describe, expect, it } from "vitest";
import { LedgerEntryKind, toBusinessDay } from "@mtm/domain";
import { postLedgerLines } from "../../src/ledger/write-path";
import { createManager, db, resetDatabase } from "../support/helpers";

/**
 * The one ledger insert refuses a set of lines that are not one movement: its
 * lines are posted together, on the one day the closing gives them, and a set
 * that disagrees about the day is a writer's mistake, refused before anything
 * reaches the database.
 */

beforeEach(resetDatabase);

describe("postLedgerLines", () => {
  it("refuses the lines of one movement about two days, and writes none of them", async () => {
    const manager = await createManager();
    const groupId = crypto.randomUUID();
    const leg = (account: "CASH" | "MAINTENANCE_FUND", amount: number, day: string) => ({
      account,
      amount,
      date: toBusinessDay(day),
      kind: LedgerEntryKind.TRANSFER,
      note: "top-up",
      groupId,
    });

    await expect(
      db.$transaction((tx) =>
        postLedgerLines(
          tx,
          [leg("CASH", -4_000, "2026-09-07"), leg("MAINTENANCE_FUND", 4_000, "2026-09-08")],
          manager.id,
        ),
      ),
    ).rejects.toThrow(/about the same day/);
    expect(await db.ledgerEntry.count()).toBe(0);
  });

  it("posts nothing for no lines", async () => {
    const manager = await createManager();
    await db.$transaction((tx) => postLedgerLines(tx, [], manager.id));
    expect(await db.ledgerEntry.count()).toBe(0);
  });
});
