import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION, UTF8_BOM, toBusinessDay } from "@mtm/domain";
import { clampExportRange, csvFileName, isDataset } from "../../src/reporting/export";
import { recordExpense } from "../../src/documents/expenses";
import { recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { recordContribution } from "../../src/documents/contributions";
import { createDebt } from "../../src/documents/debts";
import { recordRepayment } from "../../src/documents/repayments";
import { recordCashCount, voidCashCount } from "../../src/documents/cash-counts";
import { recordAdjustment } from "../../src/ledger/movements";
import {
  createManager,
  createMotorcycle,
  createPartner,
  mutationId,
  resetDatabase,
} from "../support/helpers";
import { csvLines, readCsv } from "../support/csv";
import type { Actor } from "../../src/shared/actor";
import { clockAt, restoreClock, TODAY } from "../support/clock";

/**
 * Getting the figures out.
 *
 * What is checked here is not the shape of the columns but the two properties
 * that make an export usable: an amount is never ambiguous, and a description
 * typed on a phone cannot shift the columns after it.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

describe("isDataset", () => {
  it("accepts only what can be exported", () => {
    expect(isDataset("journal")).toBe(true);
    expect(isDataset("contributions")).toBe(true);
    expect(isDataset("debts")).toBe(true);
    expect(isDataset("repayments")).toBe(true);
    expect(isDataset("../../etc/passwd")).toBe(false);
    expect(isDataset("users")).toBe(false);
  });
});

/** A full day at the fleet's default target. */
const TARGET = OPERATION.defaultDailyTarget;

describe("exporting revenue", () => {
  it("names the file after the dataset and the period", () => {
    expect(csvFileName("revenues", clampExportRange(DAY, toBusinessDay("2026-09-11")))).toBe(
      "mytaximanager-revenues-2026-09-07-2026-09-11.csv",
    );
  });

  it("gives each amount its integer units, its notation and its currency", async () => {
    const motorcycle = await createMotorcycle();
    await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: TARGET,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      manager,
    );

    const content = await readCsv("revenues", DAY, DAY);
    const [header, row] = csvLines(content);

    const columns = header!.split(",");
    const values = row!.split(",");
    const at = (name: string) => values[columns.indexOf(name)];

    // Minor units and notation are the same figure in a currency with no
    // subunit, and differ by a factor of 100 in one with centimes; the
    // currency column is what says which. Both are read from the fleet's
    // terms, so this holds whichever currency a deployment runs on.
    const notated = (TARGET / 10 ** OPERATION.currency.minorUnitExponent).toFixed(
      OPERATION.currency.minorUnitExponent,
    );
    expect(at("amount_minor_units")).toBe(String(TARGET));
    expect(at("amount")).toBe(notated);
    expect(at("currency")).toBe(OPERATION.currency.code);
  });

  it("keeps a voided row, marked", async () => {
    // Dropping it would produce an export that cannot be reconciled against
    // the journal, which shows both the mistake and its correction.
    const motorcycle = await createMotorcycle();
    const { revenue } = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: TARGET,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      manager,
    );
    await voidRevenue(revenue.id, "counted twice", manager);

    const content = await readCsv("revenues", DAY, DAY);
    const [header, row] = csvLines(content);
    const columns = header!.split(",");

    // The day it was voided, in the fleet's calendar: a reader can tell how
    // the row stood on any day, which a yes/no read today could not.
    expect(row!.split(",")[columns.indexOf("voided_on")]).toBe(TODAY);
    expect(content).toContain("counted twice");
  });
});

describe("exporting expenses", () => {
  it("does not let a description shift the columns after it", async () => {
    // A description is free text typed on a phone. This one carries a comma, a
    // quote and a line break — everything that would end a field early.
    const description = 'Chain, "urgent"\nand labour';
    await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "REPAIR",
        amount: 12_500,
        account: "CASH",
        motorcycleId: null,
        description,
        supplier: null,
      },
      manager,
    );

    const content = await readCsv("expenses", DAY, DAY);
    const body = content.replace(UTF8_BOM, "").split("\r\n")[1] ?? "";

    expect(body.startsWith(`${DAY},REPAIR,"Chain, ""urgent""`)).toBe(true);
    // The amount is still the fourth field of that row, not somewhere else.
    expect(content).toContain(`,12500,12500,${OPERATION.currency.code},CASH,`);
  });
});

describe("exporting contributions and debts", () => {
  it("exports a contribution with its purpose", async () => {
    const partner = await createPartner();
    await recordContribution(
      {
        clientMutationId: mutationId(),
        date: DAY,
        partnerId: partner.id,
        amount: 100_000,
        purpose: "Moto 3",
        reference: "REF-1",
      },
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );

    const content = await readCsv("contributions", DAY, DAY);
    const [header, row] = csvLines(content);
    const columns = header!.split(",");
    const values = row!.split(",");
    const at = (name: string) => values[columns.indexOf(name)];

    expect(at("purpose")).toBe("Moto 3");
    expect(at("amount_minor_units")).toBe("100000");
    expect(at("partner")).toBe("Test partner");
  });

  it("exports a debt with outstanding balance", async () => {
    // Written on the day it is dated: the export reads a period as it stood.
    clockAt(new Date(`${DAY}T14:00:00.000Z`));
    await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Motorcycle dealer",
        initialAmount: 500_000,
        contractedOn: DAY,
        dueOn: toBusinessDay("2026-10-01"),
        description: "Moto 4 balance",
      },
      manager,
    );

    restoreClock();
    const content = await readCsv("debts", DAY, DAY);
    const [header, row] = csvLines(content);
    const columns = header!.split(",");
    const values = row!.split(",");
    const at = (name: string) => values[columns.indexOf(name)];

    expect(at("counterparty")).toBe("Motorcycle dealer");
    expect(at("outstanding_minor_units")).toBe("500000");
    expect(at("description")).toBe("Moto 4 balance");
    expect(at("settled")).toBe("no");
  });

  it("exports each repayment with its debt and note", async () => {
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Motorcycle dealer",
        initialAmount: 500_000,
        contractedOn: DAY,
        dueOn: toBusinessDay("2026-10-01"),
        description: null,
      },
      manager,
    );
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 50_000,
        account: "CASH",
        note: "partial",
      },
      manager,
    );

    const content = await readCsv("repayments", DAY, DAY);
    const [header, row] = csvLines(content);
    const columns = header!.split(",");
    const values = row!.split(",");
    const at = (name: string) => values[columns.indexOf(name)];

    expect(isDataset("repayments")).toBe(true);
    expect(at("counterparty")).toBe("Motorcycle dealer");
    expect(at("amount_minor_units")).toBe("50000");
    expect(at("note")).toBe("partial");
    expect(at("voided_on")).toBe("");
    expect(at("debt_id")).toBe(debt.id);
  });
});

describe("exporting the journal", () => {
  it("reports every entry a day produced, oldest first", async () => {
    const motorcycle = await createMotorcycle();
    await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: TARGET,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      manager,
    );

    const content = await readCsv("journal", DAY, DAY);
    const rows = csvLines(content);

    // Both accounts were fed: the cash share and the maintenance share.
    expect(rows).toHaveLength(3);
    expect(rows[1]).toContain("motorcycle 1");
  });

  it("reports nothing outside the period, and still writes a header", async () => {
    const content = await readCsv("journal", DAY, DAY);
    expect(csvLines(content)).toHaveLength(1);
  });

  it("names the count behind a count's gap and its reversal, and nothing behind a manual adjustment", async () => {
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 10_000,
        reason: "opening float",
      },
      manager,
    );
    const { count } = await recordCashCount(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        counted: 8_000,
        note: "two notes short",
      },
      manager,
    );
    await voidCashCount(count.id, "counted the wrong box", manager);

    const [header, ...rows] = csvLines(await readCsv("journal", DAY, DAY));
    const columns = header!.split(",");
    const read = (row: string) => {
      const cells = row.split(",");
      const at = (column: string) => cells[columns.indexOf(column)];
      return { kind: at("kind"), amount: at("amount_minor_units"), source: at("source") };
    };

    expect(rows.map(read)).toEqual([
      { kind: "ADJUSTMENT", amount: "10000", source: "" },
      { kind: "ADJUSTMENT", amount: "-2000", source: `count of ${DAY}` },
      { kind: "REVERSAL", amount: "2000", source: `count of ${DAY}` },
    ]);
  });
});

describe("clampExportRange", () => {
  it("leaves a range alone, however long", () => {
    expect(clampExportRange(toBusinessDay("2026-01-01"), toBusinessDay("2026-01-31"))).toEqual({
      from: toBusinessDay("2026-01-01"),
      to: toBusinessDay("2026-01-31"),
    });
    expect(clampExportRange(toBusinessDay("2020-01-01"), toBusinessDay("2026-09-07"))).toEqual({
      from: toBusinessDay("2020-01-01"),
      to: toBusinessDay("2026-09-07"),
    });
  });

  it("never runs backwards", () => {
    expect(clampExportRange(toBusinessDay("2026-01-31"), toBusinessDay("2026-01-01"))).toEqual({
      from: toBusinessDay("2026-01-01"),
      to: toBusinessDay("2026-01-01"),
    });
  });

  it("reads the whole history asked for, the day-by-day datasets too", async () => {
    // A contribution three years back is in an export of every year since.
    const partner = await createPartner();
    await recordContribution(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2023-03-01"),
        partnerId: partner.id,
        amount: 100_000,
        purpose: null,
        reference: null,
      },
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );
    expect(csvLines(await readCsv("contributions", toBusinessDay("2023-01-01"), DAY))).toHaveLength(
      2,
    );
    // Its ledger line too: the journal is no longer cut at a year.
    const journal = csvLines(await readCsv("journal", toBusinessDay("2023-01-01"), DAY));
    expect(journal.some((line) => line.includes("2023-03-01"))).toBe(true);
  });
});
