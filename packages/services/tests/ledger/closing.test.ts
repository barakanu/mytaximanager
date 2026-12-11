import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addDays,
  businessDayToDate,
  dateToBusinessDay,
  toBusinessDay,
  type BusinessDay,
} from "@mtm/domain";
import { Prisma, LEGACY_FLEET_ID } from "@mtm/database";
import {
  closePeriod,
  closingWindow,
  currentClosing,
  postingDayFor,
} from "../../src/ledger/closing";
import { recordContribution } from "../../src/documents/contributions";
import { recordExpense, voidExpense } from "../../src/documents/expenses";
import { accountBalances } from "../../src/ledger/balances";
import { recordAdjustment, recordTransfer, voidLedgerGroup } from "../../src/ledger/movements";
import { recordPayout } from "../../src/documents/payouts";
import { performanceReport } from "../../src/reporting/performance";
import { voidRevenue } from "../../src/documents/revenues";
import { recordMotorcycleSale } from "../../src/documents/sales";
import {
  asOwner,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  literal,
  mutationId,
  resetDatabase,
  takings,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { clockAt, restoreClock, TODAY } from "../support/clock";

/**
 * Closing the books: a balance reported for a closed day never moves again.
 *
 * Days are counted back from the fleet's today, because a closing can only
 * reach a day that is over, and entries cannot be dated ahead of today.
 */

let manager: Actor;
let managerId: string;
/** The fleet's day in every test here: the suite's (`support/clock.ts`). */
const today = TODAY;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

describe("postingDayFor", () => {
  it("posts a day that is still open on that day, and a closed one on the first open day", () => {
    expect(postingDayFor(toBusinessDay("2026-08-31"), null)).toEqual({
      postedOn: toBusinessDay("2026-08-31"),
      occurredOn: null,
    });
    expect(postingDayFor(toBusinessDay("2026-09-01"), toBusinessDay("2026-08-31"))).toEqual({
      postedOn: toBusinessDay("2026-09-01"),
      occurredOn: null,
    });
    expect(postingDayFor(toBusinessDay("2026-08-20"), toBusinessDay("2026-08-31"))).toEqual({
      postedOn: toBusinessDay("2026-09-01"),
      occurredOn: toBusinessDay("2026-08-20"),
    });
  });
});

describe("closingWindow", () => {
  const today = toBusinessDay("2026-09-10");
  const start = toBusinessDay("2026-01-05");

  it("runs from the day after the last closing through yesterday", () => {
    expect(closingWindow({ closedThrough: toBusinessDay("2026-08-31") }, today, start)).toEqual({
      earliest: toBusinessDay("2026-09-01"),
      latest: toBusinessDay("2026-09-09"),
    });
  });

  it("has no window once the books are closed through yesterday", () => {
    expect(closingWindow({ closedThrough: toBusinessDay("2026-09-09") }, today, start)).toBeNull();
  });

  it("offers a first closing from the activity's first day", () => {
    expect(closingWindow(null, today, start)).toEqual({
      earliest: start,
      latest: toBusinessDay("2026-09-09"),
    });
  });
});

describe("closing a period", () => {
  it("only closes a day that is over, only forward, and records who closed it", async () => {
    await expect(closePeriod(today, manager)).rejects.toMatchObject({
      messageKey: "closing.notOver",
    });

    const closing = await closePeriod(addDays(today, -3), manager, "August reported");
    expect(closing).toMatchObject({
      closedThrough: addDays(today, -3),
      note: "August reported",
      closedBy: { id: managerId },
    });

    await expect(closePeriod(addDays(today, -5), manager)).rejects.toMatchObject({
      messageKey: "closing.alreadyClosed",
      params: { day: addDays(today, -3) },
    });
    expect((await currentClosing())?.closedThrough).toBe(addDays(today, -3));
    expect(await db.auditEvent.count({ where: { action: "PERIOD_CLOSED" } })).toBe(1);
  });

  it("is refused by the database when moved back, reopened, or closed through today", async () => {
    await closePeriod(addDays(today, -3), manager);
    const row = await db.periodClosing.findFirstOrThrow();

    // The application holds no grant to move or remove a closing; the owner,
    // who could grant one, still meets the trigger.
    await expect(
      db.periodClosing.update({
        where: { id: row.id },
        data: { closedThrough: businessDayToDate(addDays(today, -10)) },
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(db.periodClosing.delete({ where: { id: row.id } })).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      asOwner(
        `UPDATE period_closings SET "closedThrough" = ${literal(addDays(today, -10))}::date
          WHERE id = ${literal(row.id)}`,
      ),
    ).rejects.toThrow(/stays closed/);
    await expect(
      asOwner(`DELETE FROM period_closings WHERE id = ${literal(row.id)}`),
    ).rejects.toThrow(/stays closed/);
    await expect(
      db.periodClosing.create({ data: { closedThrough: businessDayToDate(addDays(today, -4)) } }),
    ).rejects.toThrow(/already closed/);
    // "Over" by the database's own clock, which the trigger reads: its day
    // where the fleet operates, whatever day the suite's clock says.
    const [fleetDay] = await db.$queryRaw<{ day: Date }[]>`
      SELECT (now() AT TIME ZONE "timeZone")::date AS day FROM operations
    `;
    await expect(
      db.periodClosing.create({ data: { closedThrough: fleetDay!.day } }),
    ).rejects.toThrow(/day that is over/);
  });
});

describe("two closings at once", () => {
  it("close the books once: one lands, the other is told it came too late", async () => {
    const through = addDays(today, -2);
    const outcomes = await Promise.allSettled([
      closePeriod(through, manager, "first"),
      closePeriod(through, manager, "second"),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const [refused] = outcomes.filter((outcome) => outcome.status === "rejected");
    expect(refused?.reason).toMatchObject({
      code: "CONFLICT",
      messageKey: "closing.alreadyClosed",
      params: { day: through },
    });
    expect(await db.periodClosing.count()).toBe(1);
    expect(await db.auditEvent.count({ where: { action: "PERIOD_CLOSED" } })).toBe(1);
  });

  it("answers the closing it wrote, with the note as the schema left it", async () => {
    const closing = await closePeriod(addDays(today, -1), manager, "");
    expect(closing).toMatchObject({ closedThrough: addDays(today, -1), note: null });
    expect(closing.closedBy?.id).toBe(manager.id);
  });
});

describe("after a closing", () => {
  it("posts takings for a closed day on the first open day, and the record keeps its day", async () => {
    const motorcycle = await createMotorcycle();
    const closed = addDays(today, -2);
    const day = addDays(today, -4);
    await closePeriod(closed, manager);

    const revenue = await takings(manager, motorcycle.id, day);

    expect(dateToBusinessDay(revenue.date)).toBe(day);
    const lines = await db.ledgerEntry.findMany({ where: { revenueId: revenue.id } });
    expect(lines.map((line) => dateToBusinessDay(line.date))).toEqual(
      lines.map(() => addDays(closed, 1)),
    );
    expect(lines.map((line) => line.occurredOn && dateToBusinessDay(line.occurredOn))).toEqual(
      lines.map(() => day),
    );

    // Performance still places the day where it happened.
    const report = await performanceReport(day, day);
    expect(report.overall.actual).toBe(6_000);
  });

  it("keeps a closed day's balance where it was reported through a void and a re-entry", async () => {
    // The audit's scenario: takings recorded, the day reported and closed, the
    // entry found wrong afterwards, voided and entered again for the same day.
    const motorcycle = await createMotorcycle();
    const day = addDays(today, -3);
    const revenue = await takings(manager, motorcycle.id, day, 6_000);
    await closePeriod(day, manager);
    const reported = await accountBalances(day);

    await voidRevenue(revenue.id, "the driver paid 5,500", manager);
    await takings(manager, motorcycle.id, day, 5_500);

    expect(await accountBalances(day)).toEqual(reported);
    // Today's balance carries the correction: the 6,000 out, the 5,500 in.
    expect((await accountBalances(today)).total).toBe(5_500);
  });

  it("posts a transfer or an adjustment about a closed day later, and replays it the same", async () => {
    const closed = addDays(today, -2);
    const day = addDays(today, -5);
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: addDays(today, -6),
        account: "CASH",
        direction: "IN",
        amount: 9_000,
        reason: "float",
      },
      manager,
    );
    await closePeriod(closed, manager);

    const transfer = {
      clientMutationId: mutationId(),
      date: day,
      amount: 1_000,
      from: "CASH" as const,
      to: "MAINTENANCE_FUND" as const,
      label: "top-up",
    };
    const first = await recordTransfer(transfer, manager);
    const replay = await recordTransfer(transfer, manager);

    expect(first.alreadyRecorded).toBe(false);
    expect(replay.alreadyRecorded).toBe(true);
    const legs = await db.ledgerEntry.findMany({ where: { groupId: transfer.clientMutationId } });
    expect(new Set(legs.map((leg) => dateToBusinessDay(leg.date)))).toEqual(
      new Set([addDays(closed, 1)]),
    );
  });

  it("is refused by the database when a line is posted on a closed day by hand", async () => {
    const closed = addDays(today, -2);
    await closePeriod(closed, manager);
    await expect(
      db.$executeRaw(Prisma.sql`
        INSERT INTO ledger_entries (id, account, amount, date, kind, note, "groupId")
        VALUES (gen_random_uuid(), 'CASH', 100, ${businessDayToDate(closed)}, 'ADJUSTMENT', 'x', gen_random_uuid())
      `),
    ).rejects.toThrow(/closed through/);
  });

  it("never turns a write racing a closing into a refusal", async () => {
    const motorcycle = await createMotorcycle();
    const results = await Promise.allSettled([
      takings(manager, motorcycle.id, addDays(today, -4)),
      closePeriod(addDays(today, -2), manager),
    ]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
  });

  it("posts a sale and a payout about a closed day on the first open day", async () => {
    const partner = await createPartner();
    const motorcycle = await createMotorcycle({ number: 2 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(addDays(today, -6)) },
    });
    await recordContribution(
      {
        clientMutationId: mutationId(),
        date: addDays(today, -6),
        partnerId: partner.id,
        amount: 1,
      },
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );
    const closed = addDays(today, -2);
    await closePeriod(closed, manager);

    const { sale } = await recordMotorcycleSale(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: addDays(today, -5),
        amount: 250_000,
        account: "CASH",
      },
      manager,
    );
    const { payout } = await recordPayout(
      {
        clientMutationId: mutationId(),
        partnerId: partner.id,
        date: addDays(today, -4),
        amount: 50_000,
        account: "CASH",
      },
      manager,
    );

    const lines = await db.ledgerEntry.findMany({
      where: { OR: [{ saleId: sale.id }, { payoutId: payout.id }] },
      orderBy: { amount: "desc" },
    });
    expect(
      lines.map((line) => [
        dateToBusinessDay(line.date),
        line.occurredOn && dateToBusinessDay(line.occurredOn),
      ]),
    ).toEqual([
      [addDays(closed, 1), addDays(today, -5)],
      [addDays(closed, 1), addDays(today, -4)],
    ]);
  });
});

describe("a correction after a closing", () => {
  async function fuelBought(day: BusinessDay) {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: day,
        category: "FUEL",
        amount: 3_000,
        account: "CASH",
        description: "Fuel",
      },
      manager,
    );
    return expense;
  }

  afterEach(() => {
    restoreClock();
  });

  it("posts a void read on a day closed meanwhile on the first open day", async () => {
    // The correction is made on a day the books were closed through by the time
    // it posts: a clock behind the closing's, or a void that waited on a lock
    // across midnight. Its reversal is about that day and posted on the next
    // open one, exactly like any other line — never refused, never dated back.
    const expense = await fuelBought(addDays(today, -3));
    const closed = addDays(today, -1);
    await closePeriod(closed, manager);

    clockAt(new Date(`${closed}T12:00:00Z`));
    await voidExpense(expense.id, "bought for another fleet", manager);
    restoreClock();

    const reversal = await db.ledgerEntry.findFirstOrThrow({
      where: { expenseId: expense.id, kind: "REVERSAL" },
    });
    expect(dateToBusinessDay(reversal.date)).toBe(today);
    expect(reversal.occurredOn && dateToBusinessDay(reversal.occurredOn)).toBe(closed);
    expect(await accountBalances(closed)).toMatchObject({ cash: -3_000 });
    expect((await accountBalances(today)).cash).toBe(0);
  });

  it("never turns a void racing a closing into a refusal", async () => {
    const expense = await fuelBought(addDays(today, -3));
    const { groupId } = await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: addDays(today, -3),
        amount: 1_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "top-up",
      },
      manager,
    );

    const results = await Promise.allSettled([
      voidExpense(expense.id, "typed twice", manager),
      voidLedgerGroup(groupId, "wrong way", manager),
      closePeriod(addDays(today, -1), manager),
    ]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    const reversals = await db.ledgerEntry.findMany({ where: { kind: "REVERSAL" } });
    expect(reversals).toHaveLength(3);
    expect(new Set(reversals.map((line) => dateToBusinessDay(line.date)))).toEqual(
      new Set([today]),
    );
  });
});
