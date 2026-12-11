import { beforeEach, describe, expect, it } from "vitest";
import { addDays, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { closePeriod } from "../../src/ledger/closing";
import { recordAdjustment } from "../../src/ledger/movements";
import {
  bookBalanceThrough,
  cashCountsOn,
  correctCashCount,
  getCashCount,
  liveCashCount,
  recordCashCount,
  voidCashCount,
} from "../../src/documents/cash-counts";
import { correctExpense, recordExpense, voidExpense } from "../../src/documents/expenses";
import { accountBalances } from "../../src/ledger/balances";
import type { Actor } from "../../src/shared/actor";
import {
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
  takings,
} from "../support/helpers";

/**
 * A count reconciles one account: the drawer is what was typed, the books are
 * read in the same transaction, and the gap is the adjustment — or no line,
 * when the two already agree.
 */

const DAY = toBusinessDay("2026-09-07");

async function manager() {
  return createManager(`count-${crypto.randomUUID()}@test.local`);
}

/** Cash put in the books on `DAY`: what the counts below are judged against. */
async function float(actor: Actor, amount = 10_000): Promise<void> {
  await recordAdjustment(
    {
      clientMutationId: mutationId(),
      date: DAY,
      account: "CASH",
      direction: "IN",
      amount,
      reason: "opening float",
    },
    actor,
  );
}

/** A count of the cash on `DAY`, short or over, with the reason a gap owes. */
function counted(amount: number, note: string | null = "counted twice") {
  return {
    clientMutationId: mutationId(),
    date: DAY,
    account: "CASH" as const,
    counted: amount,
    note,
  };
}

beforeEach(async () => {
  await resetDatabase();
});

describe("recordCashCount", () => {
  it("records a match without moving the books", async () => {
    const actor = await manager();
    const { count, alreadyRecorded } = await recordCashCount(
      { clientMutationId: mutationId(), date: DAY, account: "CASH", counted: 0, note: null },
      actor,
    );

    expect(alreadyRecorded).toBe(false);
    expect(count).toMatchObject({ countedAmount: 0, bookBalance: 0, variance: 0, note: null });
    expect(await db.ledgerEntry.count({ where: { cashCountId: count.id } })).toBe(0);
    expect(await accountBalances(DAY)).toMatchObject({ cash: 0 });
  });

  it("posts the gap so the books come to what was counted", async () => {
    const actor = await manager();
    await float(actor);

    const { count } = await recordCashCount(counted(8_000, "two notes short"), actor);

    expect(count).toMatchObject({ bookBalance: 10_000, variance: -2_000 });
    const line = await db.ledgerEntry.findFirstOrThrow({ where: { cashCountId: count.id } });
    expect(line).toMatchObject({
      kind: "ADJUSTMENT",
      account: "CASH",
      amount: -2_000,
      note: "two notes short",
      groupId: null,
    });
    expect(await accountBalances(DAY)).toMatchObject({ cash: 8_000 });
  });

  it("asks why when the drawer and the books disagree", async () => {
    const actor = await manager();
    await expect(
      recordCashCount(
        { clientMutationId: mutationId(), date: DAY, account: "CASH", counted: 500, note: null },
        actor,
      ),
    ).rejects.toMatchObject({
      messageKey: "validation.cashCountReason",
      params: { field: "note" },
    });
    expect(await db.cashCount.count()).toBe(0);
  });

  it("replays the same count and refuses the id spent on another", async () => {
    const actor = await manager();
    const clientMutationId = mutationId();
    const input = {
      clientMutationId,
      date: DAY,
      account: "CASH" as const,
      counted: 0,
      note: null,
    };
    const first = await recordCashCount(input, actor);
    const again = await recordCashCount(input, actor);
    expect(again.alreadyRecorded).toBe(true);
    expect(again.count.id).toBe(first.count.id);

    await expect(
      recordCashCount({ ...input, counted: 100, note: "different" }, actor),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
  });

  it("refuses a second live count of the same account on the same day", async () => {
    const actor = await manager();
    await recordCashCount(
      { clientMutationId: mutationId(), date: DAY, account: "CASH", counted: 0, note: null },
      actor,
    );
    await expect(
      recordCashCount(
        { clientMutationId: mutationId(), date: DAY, account: "CASH", counted: 0, note: null },
        actor,
      ),
    ).rejects.toMatchObject({ messageKey: "cashCount.alreadyForDay" });
  });
});

describe("correctCashCount", () => {
  it("voids the gap and reads the books again", async () => {
    const actor = await manager();
    await float(actor);
    const { count } = await recordCashCount(counted(8_000, "two notes short"), actor);

    const { count: successor } = await correctCashCount(
      count.id,
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        counted: 10_000,
        note: null,
      },
      "recounted in full",
      actor,
    );

    expect(successor).toMatchObject({
      countedAmount: 10_000,
      bookBalance: 10_000,
      variance: 0,
      correctsId: count.id,
      lineageId: count.lineageId,
    });
    expect(await getCashCount(count.id)).toMatchObject({ voidedAt: expect.any(Date) });
    expect(await accountBalances(DAY)).toMatchObject({ cash: 10_000 });
    expect(await db.ledgerEntry.count({ where: { cashCountId: successor.id } })).toBe(0);
  });
});

describe("voidCashCount", () => {
  it("reverses the gap and leaves the count voided", async () => {
    const actor = await manager();
    await float(actor);
    const { count } = await recordCashCount(counted(8_000, "two notes short"), actor);

    await voidCashCount(count.id, "counted the wrong box", actor);

    expect(await accountBalances(DAY)).toMatchObject({ cash: 10_000 });
    const lines = await db.ledgerEntry.findMany({ where: { cashCountId: count.id } });
    expect(lines.map((line) => line.amount).sort((a, b) => a - b)).toEqual([-2_000, 2_000]);
  });
});

describe("the day's counts", () => {
  it("are the live ones: what the day lists, and what the form opens instead of a second", async () => {
    const actor = await manager();
    const { count } = await recordCashCount(counted(0, null), actor);

    expect(await liveCashCount("CASH", DAY)).toMatchObject({ id: count.id });
    expect(await liveCashCount("MAINTENANCE_FUND", DAY)).toBeNull();
    expect((await cashCountsOn(DAY)).map((one) => one.id)).toEqual([count.id]);

    await voidCashCount(count.id, "counted the wrong box", actor);
    expect(await liveCashCount("CASH", DAY)).toBeNull();
    expect(await cashCountsOn(DAY)).toEqual([]);
  });
});

describe("a count of a day closed since", () => {
  // The first gap sits in the closed period, and its reversal on the first
  // open day. The books through the day still hold it; a count is not judged
  // against a gap that was taken back.
  it("is judged without a gap voided since, however many corrections ago", async () => {
    const actor = await manager();
    await float(actor);
    const { count: first } = await recordCashCount(counted(8_000), actor);
    await closePeriod(addDays(DAY, 3), actor);

    const { count: second } = await correctCashCount(first.id, counted(9_000), "recount", actor);
    const { count: third } = await correctCashCount(second.id, counted(9_500), "again", actor);

    expect(second).toMatchObject({ bookBalance: 10_000, variance: -1_000 });
    expect(third).toMatchObject({ bookBalance: 10_000, variance: -500 });
    // The closed day reads as it was reported; the books come to the count.
    expect(await accountBalances(DAY)).toMatchObject({ cash: 8_000 });
    expect(await accountBalances()).toMatchObject({ cash: 9_500 });
  });

  it("is judged without the gap of a count voided before it", async () => {
    const actor = await manager();
    await float(actor);
    const { count: first } = await recordCashCount(counted(8_000), actor);
    await closePeriod(addDays(DAY, 3), actor);
    await voidCashCount(first.id, "counted the wrong box", actor);

    // What the form shows is what the count is then judged against.
    expect(await bookBalanceThrough("CASH", DAY)).toBe(10_000);
    const { count: fresh } = await recordCashCount(counted(9_000), actor);

    expect(fresh).toMatchObject({ bookBalance: 10_000, variance: -1_000 });
    expect(await accountBalances()).toMatchObject({ cash: 9_000 });
  });
});

describe("a count of a day the books were written about since", () => {
  // Each of these lines is posted after the day that is counted: on the first
  // open day, or on the day of the correction. The drawer of that day already
  // held what they say, so a count that matches it posts nothing — judged on
  // the posting date, it would have posted the same amount a second time.
  function fuel(amount: number) {
    return {
      clientMutationId: mutationId(),
      date: DAY,
      category: "FUEL" as const,
      amount,
      account: "CASH" as const,
      description: "Fuel",
    };
  }

  it("counts a movement about the closed day, posted on the first open one", async () => {
    const actor = await manager();
    await float(actor);
    await closePeriod(addDays(DAY, 3), actor);
    await float(actor, 500);

    expect(await bookBalanceThrough("CASH", DAY)).toBe(10_500);
    const { count } = await recordCashCount(counted(10_500, null), actor);

    expect(count).toMatchObject({ bookBalance: 10_500, variance: 0 });
    // The closed day reads as it was reported; the books are the drawer.
    expect(await accountBalances(DAY)).toMatchObject({ cash: 10_000 });
    expect(await accountBalances()).toMatchObject({ cash: 10_500 });
  });

  it("counts a cost corrected since as the cost that replaced it", async () => {
    const actor = await manager();
    await float(actor);
    const { expense } = await recordExpense(fuel(500), actor);
    await correctExpense(expense.id, fuel(600), "the receipt says 600", actor);

    expect(await bookBalanceThrough("CASH", DAY)).toBe(9_400);
    const { count } = await recordCashCount(counted(9_400, null), actor);

    expect(count).toMatchObject({ bookBalance: 9_400, variance: 0 });
    expect(await accountBalances()).toMatchObject({ cash: 9_400 });
  });

  it("does not count a cost voided since", async () => {
    const actor = await manager();
    await float(actor);
    const { expense } = await recordExpense(fuel(500), actor);
    await voidExpense(expense.id, "entered twice", actor);

    const { count } = await recordCashCount(counted(9_800, "two notes short"), actor);

    expect(count).toMatchObject({ bookBalance: 10_000, variance: -200 });
    expect(await accountBalances()).toMatchObject({ cash: 9_800 });
  });
});

describe("a count of a day before a later count", () => {
  // The later count brought the books to the drawer of its day. A gap posted
  // or taken back about an earlier day would move them under it, and it would
  // go on saying the drawer matched.
  const NEXT = addDays(DAY, 1);
  const countedSince = { messageKey: "cashCount.countedSince", params: { day: NEXT } };

  it("refuses a gap, and records a match", async () => {
    const actor = await manager();
    await float(actor);
    const { count: later } = await recordCashCount({ ...counted(10_000, null), date: NEXT }, actor);

    await expect(recordCashCount(counted(9_000), actor)).rejects.toMatchObject(countedSince);
    expect(await liveCashCount("CASH", DAY)).toBeNull();
    expect(await bookBalanceThrough("CASH", NEXT)).toBe(10_000);

    // A drawer that matched moves nothing under the later count.
    const { count } = await recordCashCount(counted(10_000, null), actor);
    expect(count).toMatchObject({ variance: 0 });
    expect(await getCashCount(later.id)).toMatchObject({ voidedAt: null, variance: 0 });
  });

  it("is not held by a later count of the other account", async () => {
    const actor = await manager();
    await float(actor);
    await recordCashCount(
      { ...counted(0, null), date: NEXT, account: "MAINTENANCE_FUND" as const },
      actor,
    );

    const { count } = await recordCashCount(counted(9_000), actor);
    expect(count).toMatchObject({ variance: -1_000 });
  });

  it("is recorded once the later count is voided, which is then counted again", async () => {
    const actor = await manager();
    await float(actor);
    const { count: later } = await recordCashCount({ ...counted(10_000, null), date: NEXT }, actor);

    await voidCashCount(later.id, "the day before was never entered", actor);
    await recordCashCount(counted(9_000), actor);
    const { count: again } = await recordCashCount({ ...counted(10_000), date: NEXT }, actor);

    // The same drawer, judged against books the earlier count has moved.
    expect(again).toMatchObject({ bookBalance: 9_000, variance: 1_000 });
    expect(await accountBalances()).toMatchObject({ cash: 10_000 });
  });

  it("keeps its gap when it is voided, and gives up a match", async () => {
    const actor = await manager();
    await float(actor);
    const { count: short } = await recordCashCount(counted(9_000), actor);
    await recordCashCount({ ...counted(9_000, null), date: NEXT }, actor);

    await expect(voidCashCount(short.id, "counted the wrong box", actor)).rejects.toMatchObject(
      countedSince,
    );
    expect(await getCashCount(short.id)).toMatchObject({ voidedAt: null });
    expect(await bookBalanceThrough("CASH", NEXT)).toBe(9_000);

    // A count that posted no gap takes nothing back from under the later one.
    const fund = { ...counted(0, null), account: "MAINTENANCE_FUND" as const };
    const { count: matched } = await recordCashCount(fund, actor);
    await recordCashCount({ ...fund, clientMutationId: mutationId(), date: NEXT }, actor);
    await voidCashCount(matched.id, "counted the wrong box", actor);
    expect(await getCashCount(matched.id)).toMatchObject({ voidedAt: expect.any(Date) });
  });

  it("has its reason reworded, not its figure changed", async () => {
    const actor = await manager();
    await float(actor);
    const { count: short } = await recordCashCount(counted(9_000, "a note short"), actor);
    await recordCashCount({ ...counted(9_000, null), date: NEXT }, actor);

    await expect(
      correctCashCount(short.id, counted(9_500, "half a note short"), "recount", actor),
    ).rejects.toMatchObject(countedSince);
    expect(await getCashCount(short.id)).toMatchObject({ voidedAt: null });

    // The gap is taken back and posted again: the books under the later
    // count end where they were.
    const { count: reworded } = await correctCashCount(
      short.id,
      counted(9_000, "a note lost at the pump"),
      "the reason was wrong",
      actor,
    );
    expect(reworded).toMatchObject({ variance: -1_000, note: "a note lost at the pump" });
    expect(await bookBalanceThrough("CASH", NEXT)).toBe(9_000);
  });

  it("is not put back from its history with another figure", async () => {
    const actor = await manager();
    await float(actor);
    const { count: first } = await recordCashCount(counted(9_000), actor);
    const { count: second } = await correctCashCount(first.id, counted(9_500), "recount", actor);
    await recordCashCount({ ...counted(9_500, null), date: NEXT }, actor);
    const correction = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "CashCount", entityId: second.id, action: "CORRECT" },
    });

    await expect(
      revertChange(correction.id, "the first count was right", actor),
    ).rejects.toMatchObject(countedSince);
    expect(await getCashCount(second.id)).toMatchObject({ voidedAt: null });
  });
});

describe("a count beside other writes", () => {
  // Rounds, because a wait in a circle needs the two to cross: before the
  // balances were one lock taken first, most rounds ended with the database
  // giving one writer up (`40P01`) instead of the refusal a reader can act on.
  it("lets a void and a correction of one count race to one winner", async () => {
    const actor = await manager();
    await float(actor);
    for (let round = 0; round < 6; round++) {
      const day = addDays(DAY, round);
      const { count } = await recordCashCount({ ...counted(100 + round), date: day }, actor);

      const settled = await Promise.allSettled([
        voidCashCount(count.id, "counted the wrong box", actor),
        correctCashCount(count.id, { ...counted(50), date: day }, "recount", actor),
      ]);

      const refusals = settled.flatMap((one) =>
        one.status === "rejected" ? [(one.reason as { messageKey?: string }).messageKey] : [],
      );
      expect(refusals, `round ${round}`).toEqual(["correction.alreadyVoided"]);
    }
  });

  it("lets a cost move from one account to the other while takings are posted", async () => {
    const actor = await manager();
    const cost = (account: "CASH" | "MAINTENANCE_FUND") => ({
      clientMutationId: mutationId(),
      date: DAY,
      category: "FUEL" as const,
      amount: 1_000,
      account,
      description: "Fuel",
    });
    for (let round = 0; round < 12; round++) {
      const motorcycle = await createMotorcycle({ number: round + 1 });
      const { expense } = await recordExpense(cost("MAINTENANCE_FUND"), actor);

      // The correction reverses on the fund, then posts on cash; the takings
      // post on cash and the fund together.
      const settled = await Promise.allSettled([
        correctExpense(expense.id, cost("CASH"), "paid from the drawer", actor),
        takings(actor, motorcycle.id, DAY),
      ]);

      expect(
        settled.map((one) => one.status),
        `round ${round}`,
      ).toEqual(["fulfilled", "fulfilled"]);
    }
  });
});

describe("revertChange on a count", () => {
  async function correctionOf(countId: string) {
    return db.auditEvent.findFirstOrThrow({
      where: { entityType: "CashCount", entityId: countId, action: "CORRECT" },
    });
  }

  it("puts back a count that still matches the books", async () => {
    const actor = await manager();
    await float(actor);
    const { count: matched } = await recordCashCount(counted(10_000, null), actor);
    const { count: short } = await correctCashCount(matched.id, counted(9_000), "recount", actor);

    await revertChange((await correctionOf(short.id)).id, "the first count was right", actor);

    const live = await db.cashCount.findFirstOrThrow({
      where: { lineageId: matched.lineageId, voidedAt: null },
    });
    expect(live).toMatchObject({ countedAmount: 10_000, bookBalance: 10_000, variance: 0 });
    expect(await accountBalances(DAY)).toMatchObject({ cash: 10_000 });
  });

  it("refuses, where its form can say so, a match the books have since left", async () => {
    const actor = await manager();
    await float(actor);
    const { count: matched } = await recordCashCount(counted(10_000, null), actor);
    const { count: short } = await correctCashCount(matched.id, counted(9_000), "recount", actor);
    await float(actor, 300);

    const refusal: unknown = await revertChange(
      (await correctionOf(short.id)).id,
      "the first count was right",
      actor,
    ).catch((error: unknown) => error);

    // To the form, not to a `note` field the history's form does not have.
    expect(refusal).toMatchObject({ messageKey: "cashCount.booksMoved" });
    expect(refusal).not.toHaveProperty("params.field");
    expect(await getCashCount(short.id)).toMatchObject({ voidedAt: null });
  });
});
