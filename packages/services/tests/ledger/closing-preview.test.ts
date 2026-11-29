import { beforeEach, describe, expect, it } from "vitest";
import {
  Account,
  OPERATION,
  addDays,
  calendarBetween,
  membersOf,
  type BusinessDay,
} from "@mtm/domain";
import { closePeriod } from "../../src/ledger/closing";
import { closingPreview } from "../../src/ledger/closing-preview";
import { accountBalances } from "../../src/ledger/balances";
import { recordCashCount } from "../../src/documents/cash-counts";
import { recordRevenue } from "../../src/documents/revenues";
import {
  createManager,
  createMotorcycle,
  createPartner,
  createRider,
  mutationId,
  resetDatabase,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * The preview a manager reads before closing the books: which working days in
 * the period still miss takings, and the balances the closing freezes.
 */

let manager: Actor;
/** The fleet's day in every test here: the suite's (`support/clock.ts`). */
const today = TODAY;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function takings(motorcycleId: string, date: BusinessDay) {
  await recordRevenue(
    {
      clientMutationId: mutationId(),
      motorcycleId,
      date,
      amount: 6_000,
      type: "FULL_DAY",
      reason: null,
    },
    manager,
  );
}

/** Due days in the range, as the week the test database is seeded with makes them. */
async function workingDaysBetween(from: BusinessDay, to: BusinessDay): Promise<BusinessDay[]> {
  const working = new Set(OPERATION.workingDays);
  return calendarBetween(from, to)
    .filter((entry) => working.has(entry.weekday))
    .map((entry) => entry.day);
}

describe("closingPreview", () => {
  it("lists the working days since the last closing still missing takings, and the balances then", async () => {
    const through = addDays(today, -2);
    const from = addDays(today, -12);
    const motorcycle = await createMotorcycle({ enteredServiceOn: from });
    await createRider(motorcycle.id);
    await closePeriod(addDays(from, -1), manager);

    const working = await workingDaysBetween(from, through);
    const [recorded, ...rest] = working;
    await takings(motorcycle.id, recorded!);

    const preview = await closingPreview(through, manager);

    expect(preview.from).toBe(from);
    expect(preview.through).toBe(through);
    expect(preview.incompleteDays.map((entry) => entry.day)).toEqual(rest);
    expect(preview.incompleteDayCount).toBe(rest.length);
    expect(preview.balances).toEqual(await accountBalances(through));
    expect(preview.balances.total).toBeGreaterThan(0);
    expect(preview.uncountedAccounts).toEqual([...membersOf(Account)]);
  });

  it("says nothing is missing when every working day is recorded", async () => {
    const through = addDays(today, -1);
    const from = addDays(today, -6);
    const motorcycle = await createMotorcycle({ enteredServiceOn: from });
    await createRider(motorcycle.id);
    await closePeriod(addDays(from, -1), manager);
    for (const day of await workingDaysBetween(from, through)) await takings(motorcycle.id, day);

    const preview = await closingPreview(through, manager);
    expect(preview.incompleteDayCount).toBe(0);
    expect(preview.incompleteDays).toEqual([]);
  });

  it("names the accounts that have no count on the day the closing would freeze", async () => {
    const through = addDays(today, -1);
    const preview = await closingPreview(through, manager);
    expect(preview.uncountedAccounts).toEqual([...membersOf(Account)]);

    await recordCashCount(
      {
        clientMutationId: mutationId(),
        date: through,
        account: "CASH",
        counted: preview.balances.cash,
        note: null,
      },
      manager,
    );

    expect((await closingPreview(through, manager)).uncountedAccounts).toEqual([
      "MAINTENANCE_FUND",
    ]);
  });

  it("refuses a day that is not over, or one already closed, as closing would", async () => {
    await expect(closingPreview(today, manager)).rejects.toMatchObject({
      messageKey: "closing.notOver",
    });

    await closePeriod(addDays(today, -3), manager);
    await expect(closingPreview(addDays(today, -4), manager)).rejects.toMatchObject({
      messageKey: "closing.alreadyClosed",
    });
  });

  it("is refused to a partner, as closing is", async () => {
    const partner = await createPartner();
    await expect(closingPreview(addDays(today, -1), partner)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });
});
