import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION, businessDayToDate, toBusinessDay, type BusinessDay } from "@mtm/domain";
import { contributionsByPartner, totalContributed } from "../../src/documents/contributed-capital";
import { recordContribution, voidContribution } from "../../src/documents/contributions";
import {
  expenseTotal,
  expenseTotalsByCategory,
  expenseTotalsByMotorcycle,
  recordExpense,
  voidExpense,
} from "../../src/documents/expenses";

import { dayStatus } from "../../src/documents/day-status";
import { voidRevenue } from "../../src/documents/revenues";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  takings,
  putRide,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * The reads the Today, expenses and capital screens are built from.
 *
 * Each answers a narrow question — who is riding, what is still missing, where
 * the money went, whose capital this is — and each has a way of being quietly
 * wrong: a voided row still counted, a motorcycle shown the day before it
 * arrived, a breakdown whose parts do not add up to its total.
 */

const MONDAY = toBusinessDay("2026-08-31");
const TUESDAY = toBusinessDay("2026-09-01");
const WEDNESDAY = toBusinessDay("2026-09-02");
const THURSDAY = toBusinessDay("2026-09-03");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function spend(input: {
  date: BusinessDay;
  amount: number;
  category?: "FUEL" | "REPAIR" | "PARTS" | "ACQUISITION" | "INSURANCE";
  motorcycleId?: string | null;
  description?: string;
  supplier?: string | null;
}) {
  const { expense } = await recordExpense(
    {
      clientMutationId: mutationId(),
      date: input.date,
      category: input.category ?? "FUEL",
      amount: input.amount,
      account: "CASH",
      motorcycleId: input.motorcycleId ?? null,
      description: input.description ?? "Receipt",
      supplier: input.supplier ?? null,
    },
    manager,
  );
  return expense;
}

async function contribute(partnerId: string, amount: number, date = MONDAY) {
  const { contribution } = await recordContribution(
    { clientMutationId: mutationId(), date, partnerId, amount },
    manager,
  );
  return contribution;
}

describe("dayStatus — the Today screen", () => {
  it("lists the motorcycles in service that day by their dates, in number order", async () => {
    await createMotorcycle({ number: 3, enteredServiceOn: TUESDAY });
    const regular = await createMotorcycle({ number: 1 });
    const leaving = await createMotorcycle({ number: 2 });
    await db.motorcycle.update({
      where: { id: leaving.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(TUESDAY) },
    });
    // At the garage, but in service by its dates: listed, and its day says why
    // nothing is asked of it.
    const inRepair = await createMotorcycle({ number: 4 });
    await db.motorcycleStandDown.create({
      data: { motorcycleId: inRepair.id, startsOn: businessDayToDate(MONDAY), reason: "REPAIR" },
    });
    // Bought, never put on the road.
    const notYet = await createMotorcycle({ number: 5 });
    await db.motorcycle.update({ where: { id: notYet.id }, data: { enteredServiceOn: null } });

    const numbersOn = async (day: BusinessDay) =>
      (await dayStatus(day)).map((row) => row.motorcycle.number);

    expect(await numbersOn(MONDAY)).toEqual([1, 2, 4]);
    // Both boundaries are inclusive: the day it arrives and the day it leaves.
    expect(await numbersOn(TUESDAY)).toEqual([1, 2, 3, 4]);
    expect(await numbersOn(WEDNESDAY)).toEqual([1, 3, 4]);

    const [row] = await dayStatus(TUESDAY);
    expect(row?.motorcycle).toMatchObject({
      id: regular.id,
      number: 1,
      status: "ACTIVE",
      dailyTarget: OPERATION.defaultDailyTarget,
      maintenanceShare: OPERATION.defaultMaintenanceShare,
    });
    expect((await dayStatus(TUESDAY)).map((one) => one.expectation.kind)).toEqual([
      // Nobody rides these: a day with no driver.
      "NO_DRIVER",
      "NO_DRIVER",
      "NO_DRIVER",
      "STOOD_DOWN",
    ]);
  });

  it("names whoever was assigned on that day, not whoever rides today", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    const first = await createDriver("Emmy Noether");
    const second = await createDriver("Lise Meitner");
    await putRide(
      {
        motorcycleId: motorcycle.id,
        driverId: first.id,
        startsOn: toBusinessDay("2026-08-01"),
        endsOn: MONDAY,
      },
      manager,
      TODAY,
    );
    await putRide(
      { motorcycleId: motorcycle.id, driverId: second.id, startsOn: WEDNESDAY },
      manager,
      TODAY,
    );

    const driverOn = async (day: BusinessDay) => (await dayStatus(day))[0]?.driver ?? null;

    expect(await driverOn(MONDAY)).toEqual({ id: first.id, name: "Emmy Noether" });
    // Between the two assignments nobody was on it.
    expect(await driverOn(TUESDAY)).toBeNull();
    expect(await driverOn(WEDNESDAY)).toEqual({ id: second.id, name: "Lise Meitner" });
  });

  it("names the same driver the day's takings are attributed to", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    const driver = await createDriver("Chien-Shiung Wu");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: MONDAY },
      manager,
      TODAY,
    );
    await takings(manager, motorcycle.id, TUESDAY);

    const [row] = await dayStatus(TUESDAY);

    expect(row?.driver?.id).toBe(driver.id);
    expect(row?.revenue?.driver?.id).toBe(driver.id);
  });

  it("shows the day's live takings, and a voided entry as still missing", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await takings(manager, motorcycle.id, MONDAY);
    const wrong = await takings(manager, motorcycle.id, TUESDAY, 3_000, "RAIN");

    expect((await dayStatus(TUESDAY))[0]?.revenue?.id).toBe(wrong.id);

    await voidRevenue(wrong.id, "typed the wrong amount", manager);
    expect((await dayStatus(TUESDAY))[0]?.revenue).toBeNull();

    const corrected = await takings(manager, motorcycle.id, TUESDAY);
    const [row] = await dayStatus(TUESDAY);
    expect(row?.revenue?.id).toBe(corrected.id);
    expect(row?.revenue?.amount).toBe(6_000);
  });
});

describe("expense breakdowns", () => {
  it("totals each category over an inclusive period, largest first, voided left out", async () => {
    await spend({ date: MONDAY, amount: 2_000, category: "FUEL" });
    await spend({ date: WEDNESDAY, amount: 2_500, category: "FUEL" });
    await spend({ date: TUESDAY, amount: 15_000, category: "REPAIR" });
    const mistaken = await spend({ date: TUESDAY, amount: 90_000, category: "PARTS" });
    await voidExpense(mistaken.id, "recorded on the wrong motorcycle", manager);
    // Outside the period on both sides.
    await spend({ date: toBusinessDay("2026-08-30"), amount: 7_000, category: "FUEL" });
    await spend({ date: THURSDAY, amount: 7_000, category: "INSURANCE" });

    expect(await expenseTotalsByCategory(MONDAY, WEDNESDAY)).toEqual([
      { category: "REPAIR", total: 15_000, count: 1 },
      { category: "FUEL", total: 4_500, count: 2 },
    ]);
  });

  it("totals the period within every filter at once, voided left out", async () => {
    await spend({ date: MONDAY, amount: 2_000, category: "FUEL", description: "Essence" });
    await spend({ date: TUESDAY, amount: 3_000, category: "FUEL", description: "Essence" });
    await spend({ date: TUESDAY, amount: 15_000, category: "REPAIR", description: "Essence" });
    const mistaken = await spend({ date: TUESDAY, amount: 9_000, category: "FUEL" });
    await voidExpense(mistaken.id, "typed twice", manager);

    expect(await expenseTotal(MONDAY, WEDNESDAY)).toEqual({ total: 20_000, count: 3 });
    expect(await expenseTotal(MONDAY, WEDNESDAY, { category: "FUEL", q: "essence" })).toEqual({
      total: 5_000,
      count: 2,
    });
    expect(await expenseTotal(TUESDAY, TUESDAY, { category: "FUEL" })).toEqual({
      total: 3_000,
      count: 1,
    });
  });

  it("narrows the period total to the search", async () => {
    await spend({ date: MONDAY, amount: 2_000, description: "Essence Total" });
    await spend({ date: MONDAY, amount: 8_000, description: "Vidange", supplier: "Garage" });
    expect(await expenseTotalsByCategory(MONDAY, MONDAY, { q: "essence" })).toEqual([
      { category: "FUEL", total: 2_000, count: 1 },
    ]);
    expect(await expenseTotalsByCategory(MONDAY, MONDAY, { q: "garage" })).toEqual([
      { category: "FUEL", total: 8_000, count: 1 },
    ]);
  });

  it("lists a purchase booked as an expense under its own category", async () => {
    // Profitability leaves ACQUISITION out, because the purchase price already
    // is the investment. The expenses screen is a list of what was paid, and
    // a purchase was paid: it appears, under its own name, not folded into
    // anything else.
    const motorcycle = await createMotorcycle({ number: 1, purchasePrice: 850_000 });
    await spend({
      date: MONDAY,
      amount: 850_000,
      category: "ACQUISITION",
      motorcycleId: motorcycle.id,
    });
    await spend({ date: MONDAY, amount: 2_000, category: "FUEL", motorcycleId: motorcycle.id });

    expect(await expenseTotalsByCategory(MONDAY, MONDAY)).toEqual([
      { category: "ACQUISITION", total: 850_000, count: 1 },
      { category: "FUEL", total: 2_000, count: 1 },
    ]);
    expect(await expenseTotalsByMotorcycle(MONDAY, MONDAY)).toEqual([
      { motorcycleId: motorcycle.id, number: 1, total: 852_000, count: 2 },
    ]);
  });

  it("totals each motorcycle and keeps general costs as their own row", async () => {
    const one = await createMotorcycle({ number: 1 });
    const two = await createMotorcycle({ number: 2 });
    await spend({ date: MONDAY, amount: 3_000, motorcycleId: one.id });
    await spend({ date: TUESDAY, amount: 12_000, category: "REPAIR", motorcycleId: two.id });
    await spend({ date: TUESDAY, amount: 5_000, category: "INSURANCE" });
    const voided = await spend({ date: TUESDAY, amount: 40_000, motorcycleId: one.id });
    await voidExpense(voided.id, "not ours", manager);

    const byMotorcycle = await expenseTotalsByMotorcycle(MONDAY, TUESDAY);

    expect(byMotorcycle).toEqual([
      { motorcycleId: two.id, number: 2, total: 12_000, count: 1 },
      { motorcycleId: null, number: null, total: 5_000, count: 1 },
      { motorcycleId: one.id, number: 1, total: 3_000, count: 1 },
    ]);

    // The two breakdowns are of the same money.
    const sum = (rows: readonly { total: number }[]) =>
      rows.reduce((total, row) => total + row.total, 0);
    expect(sum(byMotorcycle)).toBe(sum(await expenseTotalsByCategory(MONDAY, TUESDAY)));
  });

  it("answers an empty period with no rows rather than zeros", async () => {
    expect(await expenseTotalsByCategory(MONDAY, TUESDAY)).toEqual([]);
    expect(await expenseTotalsByMotorcycle(MONDAY, TUESDAY)).toEqual([]);
  });
});

describe("contributionsByPartner — the capital screen", () => {
  it("totals each partner's live contributions, largest first, with their transfer count", async () => {
    const curie = await createPartner("curie@test.local");
    const franklin = await createPartner("franklin@test.local");
    await db.user.update({ where: { id: curie.id }, data: { name: "Marie Curie" } });
    await db.user.update({ where: { id: franklin.id }, data: { name: "Rosalind Franklin" } });

    await contribute(curie.id, 100_000);
    await contribute(franklin.id, 150_000);
    await contribute(franklin.id, 50_000, TUESDAY);
    const bounced = await contribute(curie.id, 500_000);
    await voidContribution(bounced.id, "transfer bounced", manager);

    expect(await contributionsByPartner()).toEqual([
      {
        partnerId: franklin.id,
        name: "Rosalind Franklin",
        amount: 200_000,
        inKind: 0,
        paidOut: 0,
        transfers: 2,
        share: expect.closeTo(200 / 3, 10),
      },
      {
        partnerId: curie.id,
        name: "Marie Curie",
        amount: 100_000,
        inKind: 0,
        paidOut: 0,
        transfers: 1,
        share: expect.closeTo(100 / 3, 10),
      },
    ]);
  });

  it("drops a partner whose only contribution was voided", async () => {
    const partner = await createPartner();
    const only = await contribute(partner.id, 100_000);
    await voidContribution(only.id, "sent to the wrong account", manager);

    expect(await contributionsByPartner()).toEqual([]);
    expect(await totalContributed()).toBe(0);
  });

  it("adds up to the total contributed, with each share its partner's proportion", async () => {
    const partners = await Promise.all(
      ["a", "b", "c"].map((letter) => createPartner(`partner-${letter}@test.local`)),
    );
    for (const partner of partners) await contribute(partner.id, 100_000);
    const odd = await createPartner("partner-d@test.local");
    await contribute(odd.id, 1);

    const rows = await contributionsByPartner();
    const total = await totalContributed();

    // The money always adds up exactly.
    expect(rows.reduce((sum, row) => sum + row.amount, 0)).toBe(total);
    // Each share is its partner's proportion, unrounded — the screen rounds
    // each on its own — so equal partners read equal shares, and nobody is
    // handed a tenth to make the column sum to a hundred.
    for (const row of rows) {
      expect(row.share).toBeCloseTo((row.amount / total) * 100, 10);
    }
    const [first, ...others] = rows.slice(0, 3).map((row) => row.share);
    expect(others).toEqual([first, first]);
    expect(rows[3]?.share).toBeCloseTo(100 / total, 10);
  });

  it("counts a motorcycle a partner brought in at its price, money or not", async () => {
    const owner = await createPartner("owner@test.local");
    const other = await createPartner("other@test.local");
    await contribute(other.id, 100_000);
    // The owner brought two motorcycles and no money; one is sold since,
    // and stays what they brought.
    const { id } = await createMotorcycle({ number: 1, purchasePrice: 450_000 });
    const sold = await createMotorcycle({ number: 2, purchasePrice: 350_000 });
    await createMotorcycle({ number: 3, purchasePrice: 400_000 });
    await db.motorcycle.updateMany({
      where: { id: { in: [id, sold.id] } },
      data: { contributedById: owner.id },
    });
    await db.motorcycle.update({
      where: { id: sold.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(TUESDAY) },
    });

    expect(await totalContributed()).toBe(100_000 + 800_000);
    const rows = await contributionsByPartner();
    expect(rows.map((row) => [row.partnerId, row.amount, row.inKind, row.transfers])).toEqual([
      [owner.id, 800_000, 800_000, 0],
      [other.id, 100_000, 0, 1],
    ]);
    expect(rows[0]?.share).toBeCloseTo((800 / 900) * 100, 10);
  });
});
