import { describe, expect, it } from "vitest";
import type { DayStatusRow } from "@mtm/services";
import { toBusinessDay } from "@mtm/domain";
import { dayReadRow, owedOn } from "./day-row";

const MOTORCYCLE: DayStatusRow["motorcycle"] = {
  id: "0192f3a4-5b6c-7d8e-9f01-23456789abcd",
  number: 7,
  make: "Boxer",
  status: "ACTIVE",
  dailyTarget: 350_000,
  maintenanceShare: 20,
};

const DUE: DayStatusRow["expectation"] = {
  kind: "DUE",
  target: 350_000,
  maintenanceShare: 20,
  driverId: "0192f3a4-5b6c-7d8e-9f01-bbbbbbbbbbbb",
};

const SHOWN = {
  id: "0192f3a4-5b6c-7d8e-9f01-aaaaaaaaaaaa",
  amount: 350_000,
  type: "FULL_DAY",
  reason: null,
  note: "handed over at the garage",
  createdBy: { name: "Rosalind Franklin" },
  maintenanceShare: 50_000,
} as const;

const REVENUE: NonNullable<DayStatusRow["revenue"]> = {
  ...SHOWN,
  createdBy: { id: "0192f3a4-5b6c-7d8e-9f01-dddddddddddd", name: "Rosalind Franklin" },
  date: new Date("2026-09-07T00:00:00Z"),
  target: 350_000,
  cashShare: 300_000,
  maintenanceShare: 50_000,
  lineageId: "0192f3a4-5b6c-7d8e-9f01-eeeeeeeeeeee",
  correctsId: null,
  clientMutationId: "0192f3a4-5b6c-7d8e-9f01-cccccccccccc",
  createdAt: new Date("2026-09-07T18:00:00Z"),
  voidedAt: null,
  voidReason: null,
  motorcycle: { id: MOTORCYCLE.id, number: 7, make: "Boxer" },
  driver: { id: "0192f3a4-5b6c-7d8e-9f01-bbbbbbbbbbbb", name: "Lise Meitner" },
  voidedBy: null,
  attachments: [],
  arrearsDebt: null,
  takingsCost: null,
};

describe("dayReadRow", () => {
  it("carries only the fields the two screens show", () => {
    // The record the service hands over also carries the mutation id, the
    // cash share, the driver's id and the receipts. The entry screen is a
    // client component, so anything this kept would be serialised into the page.
    const row = dayReadRow({
      expectation: DUE,
      motorcycle: MOTORCYCLE,
      driver: { id: "0192f3a4-5b6c-7d8e-9f01-bbbbbbbbbbbb", name: "Lise Meitner" },
      revenue: REVENUE,
      retention: null,
      repaidApart: 0,
    });

    expect(Object.keys(row).sort()).toEqual([
      "dailyTarget",
      "driver",
      "make",
      "motorcycleId",
      "number",
      "owed",
      "recorded",
      "repaidApart",
      "status",
    ]);
    expect(Object.keys(row.recorded!).sort()).toEqual([
      "amount",
      "createdBy",
      "id",
      "maintenanceShare",
      "note",
      "reason",
      "retention",
      "type",
    ]);
    expect(row.recorded?.maintenanceShare).toBe(50_000);
  });

  it("hands the author over by name only", () => {
    const row = dayReadRow({
      expectation: DUE,
      motorcycle: MOTORCYCLE,
      driver: null,
      revenue: REVENUE,
      retention: null,
      repaidApart: 0,
    });
    expect(row.recorded?.createdBy).toEqual({ name: "Rosalind Franklin" });
  });

  it("keeps an anonymised driver as a row with an empty name", () => {
    // Distinct from nobody on duty, which is what flattening to a bare name
    // used to lose.
    const anonymised = dayReadRow({
      expectation: DUE,
      motorcycle: MOTORCYCLE,
      driver: { id: "x", name: "" },
      revenue: null,
      retention: null,
      repaidApart: 0,
    });
    expect(anonymised.driver).toEqual({ name: "" });

    const nobody = dayReadRow({
      expectation: DUE,
      motorcycle: MOTORCYCLE,
      driver: null,
      revenue: null,
      retention: null,
      repaidApart: 0,
    });
    expect(nobody.driver).toBeNull();
  });

  it("says nothing was recorded rather than inventing an empty entry", () => {
    expect(
      dayReadRow({
        expectation: DUE,
        motorcycle: MOTORCYCLE,
        driver: null,
        revenue: null,
        retention: null,
        repaidApart: 0,
      }).recorded,
    ).toBeNull();
    expect(
      dayReadRow({
        expectation: DUE,
        motorcycle: MOTORCYCLE,
        driver: null,
        revenue: REVENUE,
        retention: null,
        repaidApart: 0,
      }).recorded,
    ).toEqual({ ...SHOWN, retention: null });
  });

  it("carries the advance collected with the takings, for the card to read back", () => {
    const retention = {
      debtId: "0192f3a4-5b6c-7d8e-9f01-ffffffffffff",
      amount: 2_000,
      account: "CASH" as const,
    };
    expect(
      dayReadRow({
        expectation: DUE,
        motorcycle: MOTORCYCLE,
        driver: null,
        revenue: REVENUE,
        retention,
        repaidApart: 0,
      }).recorded?.retention,
    ).toEqual(retention);
  });

  it("carries what the rider paid back on their own that day, takings or none", () => {
    const row = dayReadRow({
      expectation: DUE,
      motorcycle: MOTORCYCLE,
      driver: { id: "0192f3a4-5b6c-7d8e-9f01-bbbbbbbbbbbb", name: "Lise Meitner" },
      revenue: null,
      retention: null,
      repaidApart: 3_000,
    });
    expect(row.recorded).toBeNull();
    expect(row.repaidApart).toBe(3_000);
  });
});

describe("what the day owes, as the screen carries it", () => {
  it("keeps the stand-down's id, reason and days, and drops the rest of the expectation", () => {
    const row = dayReadRow({
      motorcycle: MOTORCYCLE,
      expectation: {
        kind: "STOOD_DOWN",
        reason: "REPAIR",
        standDownId: "stand-down-1",
        since: toBusinessDay("2026-09-12"),
        until: null,
        dayKind: "DUE",
        target: 350_000,
      },
      driver: null,
      revenue: null,
      retention: null,
      repaidApart: 0,
    });
    expect(row.owed).toEqual({
      kind: "STOOD_DOWN",
      reason: "REPAIR",
      standDownId: "stand-down-1",
      since: "2026-09-12",
      until: null,
    });
    // Who is on duty is not the screen's to carry: it says due.
    expect(
      dayReadRow({
        motorcycle: MOTORCYCLE,
        expectation: DUE,
        driver: null,
        revenue: null,
        retention: null,
        repaidApart: 0,
      }).owed,
    ).toEqual({ kind: "DUE" });
  });
});

describe("owedOn: a page kept on the device, opened on a later day", () => {
  // Monday to Friday due, Saturday the driver's, Sunday rest.
  const WEEK = ["REST", "DUE", "DUE", "DUE", "DUE", "DUE", "DRIVER"] as const;
  const FRIDAY = toBusinessDay("2026-09-18");
  const SATURDAY = toBusinessDay("2026-09-19");
  const SUNDAY = toBusinessDay("2026-09-20");
  const MONDAY = toBusinessDay("2026-09-21");
  const rider = { name: "Lise Meitner" };

  it("reads the weekday of the day it is now in the week the page carries", () => {
    const due = { owed: { kind: "DUE" as const }, driver: rider };
    expect(owedOn(due, SATURDAY, WEEK)).toEqual({ kind: "DRIVER" });
    expect(owedOn(due, SUNDAY, WEEK)).toEqual({ kind: "REST" });
    // The driver's day rendered on Saturday is a due day again on Monday.
    expect(owedOn({ owed: { kind: "DRIVER" }, driver: rider }, MONDAY, WEEK)).toEqual({
      kind: "DUE",
    });
    expect(owedOn({ owed: { kind: "DRIVER" }, driver: null }, MONDAY, WEEK)).toEqual({
      kind: "NO_DRIVER",
    });
  });

  it("keeps a stand-down that still runs, and lets one that has ended go", () => {
    const open = {
      kind: "STOOD_DOWN" as const,
      reason: "PAPERS" as const,
      standDownId: null,
      since: toBusinessDay("2026-09-10"),
      until: null,
    };
    expect(owedOn({ owed: open, driver: rider }, MONDAY, WEEK)).toBe(open);
    const endedFriday = { ...open, until: FRIDAY };
    expect(owedOn({ owed: endedFriday, driver: rider }, FRIDAY, WEEK)).toBe(endedFriday);
    expect(owedOn({ owed: endedFriday, driver: rider }, MONDAY, WEEK)).toEqual({ kind: "DUE" });
  });
});
