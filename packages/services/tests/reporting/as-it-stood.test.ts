import { beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay, type BusinessDay } from "@mtm/domain";
import { createDebt } from "../../src/documents/debts";
import { recordRepayment, voidRepayment } from "../../src/documents/repayments";
import { recordExpense, voidExpense } from "../../src/documents/expenses";
import { capitalReport } from "../../src/reporting/capital";
import { profitabilityReport } from "../../src/reporting/profitability";
import { recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { recordMotorcycleSale, voidMotorcycleSale } from "../../src/documents/sales";
import { csvLines, readCsv } from "../support/csv";
import { createManager, createMotorcycle, db, mutationId, resetDatabase } from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { clockAt, restoreClock, TODAY } from "../support/clock";

/**
 * A figure "as of" a day is the one a reader would have seen that evening.
 *
 * The case that broke it: a record entered in June, voided in October and
 * typed again with its June date. The original was live at the end of June; the
 * replacement is dated in June. Counting both put the takings in twice, a
 * motorcycle's sale price in at the sum of two prices, and a debt half repaid
 * down as settled.
 */

const JUNE_DAY = toBusinessDay("2026-06-10");
const JUNE_END = toBusinessDay("2026-06-30");
const SEPTEMBER_END = toBusinessDay("2026-09-30");
/** Mid-afternoon, where the fleet is, on the day named. */
const afternoonOf = (day: BusinessDay) => new Date(`${day}T14:00:00.000Z`);

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

function takings(motorcycleId: string, amount: number) {
  return recordRevenue(
    { clientMutationId: mutationId(), motorcycleId, date: JUNE_DAY, amount, type: "FULL_DAY" },
    manager,
  );
}

function repair(motorcycleId: string, amount: number) {
  return recordExpense(
    {
      clientMutationId: mutationId(),
      date: JUNE_DAY,
      category: "REPAIR",
      amount,
      account: "CASH",
      motorcycleId,
      description: "Brake pads",
      supplier: null,
    },
    manager,
  );
}

describe("profitability as of a day", () => {
  it("counts a record voided and typed again later once, as it stood", async () => {
    const motorcycle = await createMotorcycle({
      dailyTarget: 5_000,
      enteredServiceOn: toBusinessDay("2026-01-05"),
    });

    clockAt(afternoonOf(JUNE_DAY));
    const { revenue } = await takings(motorcycle.id, 6_000);
    const { expense } = await repair(motorcycle.id, 4_000);

    clockAt(afternoonOf(toBusinessDay("2026-10-05")));
    await voidRevenue(revenue.id, "wrong amount", manager);
    await takings(motorcycle.id, 5_500);
    await voidExpense(expense.id, "wrong amount", manager);
    await repair(motorcycle.id, 3_000);
    restoreClock();

    const [asOfJune] = await profitabilityReport(JUNE_END);
    expect(asOfJune).toMatchObject({ cumulativeRevenue: 6_000, operatingCosts: 4_000 });

    // Still before the correction was written: nothing has moved.
    const [asOfSeptember] = await profitabilityReport(SEPTEMBER_END);
    expect(asOfSeptember).toMatchObject({ cumulativeRevenue: 6_000, operatingCosts: 4_000 });

    // Once it was written, the correction alone.
    const [asOfOctober] = await profitabilityReport(toBusinessDay("2026-10-05"));
    expect(asOfOctober).toMatchObject({ cumulativeRevenue: 5_500, operatingCosts: 3_000 });
  });

  it("does not count a record written after the day, whatever day it carries", async () => {
    const motorcycle = await createMotorcycle({
      dailyTarget: 5_000,
      enteredServiceOn: toBusinessDay("2026-01-05"),
    });

    clockAt(afternoonOf(toBusinessDay("2026-07-02")));
    await takings(motorcycle.id, 6_000);
    restoreClock();

    expect((await profitabilityReport(JUNE_END))[0]?.cumulativeRevenue).toBe(0);
    expect((await profitabilityReport(toBusinessDay("2026-07-02")))[0]?.cumulativeRevenue).toBe(
      6_000,
    );
  });

  it("reads one sale price when a sale is voided and recorded again", async () => {
    const motorcycle = await createMotorcycle({ purchasePrice: 500_000 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(toBusinessDay("2026-06-01")) },
    });
    const sale = (amount: number) => ({
      clientMutationId: mutationId(),
      motorcycleId: motorcycle.id,
      date: JUNE_DAY,
      amount,
      account: "CASH" as const,
      note: null,
    });

    clockAt(afternoonOf(JUNE_DAY));
    const { sale: first } = await recordMotorcycleSale(sale(600_000), manager);
    clockAt(afternoonOf(toBusinessDay("2026-10-05")));
    await voidMotorcycleSale(first.id, "wrong price", manager);
    await recordMotorcycleSale(sale(620_000), manager);
    restoreClock();

    expect((await profitabilityReport(SEPTEMBER_END))[0]?.saleProceeds).toBe(600_000);
    expect((await profitabilityReport(toBusinessDay("2026-10-05")))[0]?.saleProceeds).toBe(620_000);
  });
});

describe("capital after a correction", () => {
  it("counts the replacement of a voided record once, and the voided one not at all", async () => {
    const motorcycle = await createMotorcycle({
      dailyTarget: 5_000,
      enteredServiceOn: toBusinessDay("2026-01-05"),
    });

    clockAt(afternoonOf(JUNE_DAY));
    const { revenue } = await takings(motorcycle.id, 6_000);
    clockAt(afternoonOf(toBusinessDay("2026-09-01")));
    await voidRevenue(revenue.id, "wrong amount", manager);
    await takings(motorcycle.id, 5_500);
    restoreClock();

    const capital = await capitalReport(TODAY);
    expect(capital.cumulativeRevenue).toBe(5_500);
    expect(capital.operatingResult).toBe(5_500);
  });
});

describe("the debts export", () => {
  it("does not show a debt settled by a repayment typed again after the period", async () => {
    clockAt(afternoonOf(toBusinessDay("2026-06-01")));
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Parts supplier",
        initialAmount: 100_000,
        contractedOn: toBusinessDay("2026-06-01"),
      },
      manager,
    );
    clockAt(afternoonOf(JUNE_DAY));
    const { debt: repaid } = await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: JUNE_DAY,
        amount: 50_000,
        account: "CASH",
      },
      manager,
    );

    clockAt(afternoonOf(toBusinessDay("2026-10-05")));
    await voidRepayment(repaid.repayments[0]!.id, "wrong amount", manager);
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: JUNE_DAY,
        amount: 100_000,
        account: "CASH",
      },
      manager,
    );
    restoreClock();

    const row = async (from: BusinessDay, to: BusinessDay) => {
      const [header, line] = csvLines(await readCsv("debts", from, to));
      const columns = header!.split(",");
      const values = line!.split(",");
      return (name: string) => values[columns.indexOf(name)];
    };

    const june = await row(toBusinessDay("2026-06-01"), JUNE_END);
    expect(june("repaid_minor_units")).toBe("50000");
    expect(june("outstanding_minor_units")).toBe("50000");
    expect(june("settled")).toBe("no");

    const october = await row(toBusinessDay("2026-10-01"), toBusinessDay("2026-10-05"));
    expect(october("repaid_minor_units")).toBe("100000");
    expect(october("settled")).toBe("yes");
  });

  it("leaves out a debt written after the period it is dated in", async () => {
    clockAt(afternoonOf(toBusinessDay("2026-07-03")));
    await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Parts supplier",
        initialAmount: 100_000,
        contractedOn: JUNE_DAY,
      },
      manager,
    );
    restoreClock();

    expect(csvLines(await readCsv("debts", toBusinessDay("2026-06-01"), JUNE_END))).toHaveLength(1);
    expect(
      csvLines(await readCsv("debts", toBusinessDay("2026-07-01"), toBusinessDay("2026-07-31"))),
    ).toHaveLength(2);
  });
});
