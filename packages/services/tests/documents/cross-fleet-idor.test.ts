import { beforeEach, describe, expect, it } from "vitest";
import { enterFleet } from "@mtm/database";
import { OPERATION, businessDayToDate } from "@mtm/domain";
import { getDebt } from "../../src/documents/debt-balances";
import { createDebt, voidDebt } from "../../src/documents/debts";
import { getExpense, recordExpense, voidExpense } from "../../src/documents/expenses";
import { getRevenue, recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { signupFleet } from "../../src/identity/signup";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";
import { db, mutationId, resetDatabase } from "../support/helpers";

/**
 * A manager who holds another fleet's UUID must not read or void that
 * fleet's books through the services. RLS plus `enterFleet(actor.fleetId)`
 * answer "not found"; the guarantee suite already proves the database hide.
 * These cases prove the writers and readers a person actually calls.
 */

const PASSWORD = "correct-horse-battery-staple";

beforeEach(resetDatabase);

async function openFleet(username: string) {
  const opened = await signupFleet({
    name: "Owner",
    fleetName: `Fleet ${username}`,
    username,
    email: `${username}@example.test`,
    password: PASSWORD,
    timeZone: "UTC",
    currencyCode: "XOF",
  });
  const actor: Actor = {
    id: opened.userId,
    fleetId: opened.fleetId,
    role: "MANAGER_PARTNER",
  };
  return { ...opened, actor };
}

async function motorcycleIn(fleetId: string, number: number) {
  enterFleet(fleetId);
  return db.motorcycle.create({
    data: {
      fleetId,
      number,
      make: "Test",
      acquiredOn: businessDayToDate(TODAY),
      enteredServiceOn: businessDayToDate(TODAY),
      purchasePrice: 500_000,
      terms: {
        create: {
          fleet: { connect: { id: fleetId } },
          startsOn: businessDayToDate(TODAY),
          dailyTarget: OPERATION.defaultDailyTarget,
          maintenanceShare: OPERATION.defaultMaintenanceShare,
        },
      },
    },
  });
}

describe("a manager holding another fleet's document id", () => {
  it("cannot read or void that fleet's revenue", async () => {
    const home = await openFleet("idor-home");
    const stranger = await openFleet("idor-stranger");
    const motorcycle = await motorcycleIn(home.fleetId, 1);

    const { revenue } = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: TODAY,
        amount: OPERATION.defaultDailyTarget,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      home.actor,
    );

    enterFleet(stranger.fleetId);
    await expect(getRevenue(revenue.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(voidRevenue(revenue.id, "typed twice", stranger.actor)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    enterFleet(home.fleetId);
    await expect(getRevenue(revenue.id)).resolves.toMatchObject({ id: revenue.id, voidedAt: null });
  });

  it("cannot read or void that fleet's expense", async () => {
    const home = await openFleet("idor-exp-home");
    const stranger = await openFleet("idor-exp-stranger");
    enterFleet(home.fleetId);

    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: TODAY,
        category: "FUEL",
        amount: 4_000,
        account: "CASH",
        description: "Fuel",
      },
      home.actor,
    );

    enterFleet(stranger.fleetId);
    await expect(getExpense(expense.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(voidExpense(expense.id, "typed twice", stranger.actor)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    enterFleet(home.fleetId);
    await expect(getExpense(expense.id)).resolves.toMatchObject({ id: expense.id, voidedAt: null });
  });

  it("cannot post takings against another fleet's motorcycle", async () => {
    const home = await openFleet("idor-moto-home");
    const stranger = await openFleet("idor-moto-stranger");
    const motorcycle = await motorcycleIn(home.fleetId, 2);

    await expect(
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: TODAY,
          amount: OPERATION.defaultDailyTarget,
          type: "FULL_DAY",
          reason: null,
          note: null,
        },
        stranger.actor,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("cannot read or void that fleet's debt", async () => {
    const home = await openFleet("idor-debt-home");
    const stranger = await openFleet("idor-debt-stranger");

    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 50_000,
        contractedOn: TODAY,
      },
      home.actor,
    );

    enterFleet(stranger.fleetId);
    await expect(getDebt(debt.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(voidDebt(debt.id, "typed twice", stranger.actor)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    enterFleet(home.fleetId);
    await expect(getDebt(debt.id)).resolves.toMatchObject({ id: debt.id, voidedAt: null });
  });
});
