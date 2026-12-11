import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { recordContribution } from "../../src/documents/contributions";
import { contributionsByPartner } from "../../src/documents/contributed-capital";
import { accountBalances } from "../../src/ledger/balances";
import { getPayout, listPayouts, recordPayout, voidPayout } from "../../src/documents/payouts";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { capitalReport } from "../../src/reporting/capital";
import { profitabilityReport } from "../../src/reporting/profitability";
import { recordRevenue } from "../../src/documents/revenues";
import {
  recordMotorcycleSale,
  salesByMotorcycle,
  voidMotorcycleSale,
} from "../../src/documents/sales";
import {
  createManager,
  createManagingPartner,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * The two money movements that used to be manual adjustments: a sold
 * motorcycle's price, and money paid out to a partner.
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

async function soldMotorcycle(number = 1, leftOn = addDays(today, -10)) {
  const motorcycle = await createMotorcycle({ number, purchasePrice: 500_000 });
  await db.motorcycle.update({
    where: { id: motorcycle.id },
    data: { status: "SOLD", leftServiceOn: businessDayToDate(leftOn) },
  });
  return motorcycle;
}

function sale(motorcycleId: string, amount = 300_000, date = addDays(today, -5)) {
  return {
    clientMutationId: mutationId(),
    motorcycleId,
    date,
    amount,
    account: "CASH" as const,
    note: null,
  };
}

describe("a motorcycle's sale", () => {
  it("puts the price in the account it was received into, once", async () => {
    const motorcycle = await soldMotorcycle();
    const input = sale(motorcycle.id);

    const first = await recordMotorcycleSale(input, manager);
    const replay = await recordMotorcycleSale(input, manager);

    expect(first.alreadyRecorded).toBe(false);
    expect(replay.alreadyRecorded).toBe(true);
    expect((await accountBalances()).cash).toBe(300_000);
    const lines = await db.ledgerEntry.findMany({ where: { saleId: first.sale.id } });
    expect(lines).toMatchObject([{ kind: "SALE", amount: 300_000, account: "CASH" }]);
  });

  it("is refused for a motorcycle not marked sold, or dated before it was bought", async () => {
    const running = await createMotorcycle({ number: 2 });
    await expect(recordMotorcycleSale(sale(running.id), manager)).rejects.toMatchObject({
      messageKey: "sale.notSold",
      params: { number: 2 },
    });

    const sold = await soldMotorcycle(3);
    await expect(
      recordMotorcycleSale(sale(sold.id, 100_000, toBusinessDay("2025-06-01")), manager),
    ).rejects.toMatchObject({ messageKey: "sale.beforeAcquisition" });
  });

  it("happens once per motorcycle, and again only after the first is voided", async () => {
    const motorcycle = await soldMotorcycle(4);
    const { sale: first } = await recordMotorcycleSale(sale(motorcycle.id), manager);

    await expect(recordMotorcycleSale(sale(motorcycle.id), manager)).rejects.toMatchObject({
      messageKey: "sale.alreadyRecorded",
    });

    await voidMotorcycleSale(first.id, "wrong price", manager);
    expect((await accountBalances()).cash).toBe(0);
    await recordMotorcycleSale(sale(motorcycle.id, 320_000), manager);

    const [live, voided] = (await salesByMotorcycle(100)).get(motorcycle.id) ?? [];
    expect(live).toMatchObject({ amount: 320_000, voidedAt: null });
    expect(voided).toMatchObject({ amount: 300_000, voidReason: "wrong price" });
  });

  it("counts towards the motorcycle's recovery, never towards its operating result", async () => {
    const motorcycle = await soldMotorcycle(5);
    await recordMotorcycleSale(sale(motorcycle.id, 300_000), manager);

    const [row] = await profitabilityReport(today);
    expect(row).toMatchObject({
      operatingResult: 0,
      saleProceeds: 300_000,
      netResult: 300_000 - 500_000,
      remainingToRecover: 200_000,
    });
  });

  it("is dated on or after the day the motorcycle left the fleet", async () => {
    // Sold on the 5th but still in the fleet until the 10th: its takings of the
    // days between would have been recorded after its price.
    const motorcycle = await soldMotorcycle(7, addDays(today, -5));
    await expect(
      recordMotorcycleSale(sale(motorcycle.id, 300_000, addDays(today, -6)), manager),
    ).rejects.toMatchObject({
      messageKey: "sale.beforeLeavingService",
      params: { number: 7, day: addDays(today, -5) },
    });
    await expect(
      recordMotorcycleSale(sale(motorcycle.id, 300_000, addDays(today, -5)), manager),
    ).resolves.toMatchObject({ alreadyRecorded: false });
  });

  it("leaves no day after it left the fleet for takings", async () => {
    const motorcycle = await soldMotorcycle(8, addDays(today, -10));
    await recordMotorcycleSale(sale(motorcycle.id), manager);
    await expect(
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: addDays(today, -9),
          amount: 6_000,
          type: "FULL_DAY",
        },
        manager,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.notInService", params: { number: 8 } });
  });

  it("keeps the motorcycle sold, gone by the sale, while the sale stands", async () => {
    const leftOn = addDays(today, -10);
    const motorcycle = await soldMotorcycle(9, leftOn);
    const { sale: recorded } = await recordMotorcycleSale(sale(motorcycle.id), manager);
    const saleDay = addDays(today, -5);
    const record = {
      id: motorcycle.id,
      number: 9,
      make: "Test",
      status: "SOLD" as const,
      acquiredOn: toBusinessDay("2026-01-01"),
      enteredServiceOn: toBusinessDay("2026-01-05"),
      leftServiceOn: leftOn,
      purchasePrice: 500_000,
      dailyTarget: 6_000,
      maintenanceShare: 1_000,
    };

    // Back in service: the fleet screen would hide the sale, and the capital
    // screen count the purchase price again.
    await expect(
      upsertMotorcycle(
        { ...record, status: "ACTIVE", leftServiceOn: null, reason: "sale coherence" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "motorcycle.saleStillLive", params: { number: 9 } });
    await expect(
      upsertMotorcycle(
        { ...record, leftServiceOn: addDays(saleDay, 1), reason: "sale coherence" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "motorcycle.exitAfterSale", params: { day: saleDay } });
    await expect(
      upsertMotorcycle(
        {
          ...record,
          acquiredOn: addDays(saleDay, 1),
          enteredServiceOn: null,
          leftServiceOn: null,
          reason: "sale coherence",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "motorcycle.exitAfterSale" });
    await expect(
      upsertMotorcycle(
        {
          ...record,
          acquiredOn: addDays(saleDay, 1),
          enteredServiceOn: null,
          leftServiceOn: saleDay,
          reason: "sale coherence",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "motorcycle.acquiredAfterSale" });

    // A correction that keeps it sold on the same terms goes through, and once
    // the sale is voided the motorcycle can be put back.
    await upsertMotorcycle(
      { ...record, leftServiceOn: saleDay, notes: "papers", reason: "sale coherence" },
      manager,
      TODAY,
    );
    await voidMotorcycleSale(recorded.id, "never sold", manager);
    await upsertMotorcycle(
      { ...record, status: "ACTIVE", leftServiceOn: null, reason: "sale coherence" },
      manager,
      TODAY,
    );
    expect(await db.motorcycle.findUniqueOrThrow({ where: { id: motorcycle.id } })).toMatchObject({
      status: "ACTIVE",
      leftServiceOn: null,
    });
  });

  it("is recorded once when the same request races itself", async () => {
    const motorcycle = await soldMotorcycle(10);
    const input = sale(motorcycle.id);

    const results = await Promise.all([
      recordMotorcycleSale(input, manager),
      recordMotorcycleSale(input, manager),
      recordMotorcycleSale(input, manager),
    ]);

    // The loser trips the one-live-sale index as often as the mutation id: it
    // is still the same request, and answered as the duplicate it is.
    expect(results.filter((result) => !result.alreadyRecorded)).toHaveLength(1);
    expect(new Set(results.map((result) => result.sale.id)).size).toBe(1);
    expect((await accountBalances()).cash).toBe(300_000);
  });

  it("refuses a replay of its id carrying another price or account", async () => {
    const motorcycle = await soldMotorcycle(11);
    const input = sale(motorcycle.id);
    await recordMotorcycleSale(input, manager);

    await expect(
      recordMotorcycleSale({ ...input, amount: 310_000 }, manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
    await expect(
      recordMotorcycleSale({ ...input, account: "MAINTENANCE_FUND" }, manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
  });

  it("is refused by the database when its facts are edited in place", async () => {
    const motorcycle = await soldMotorcycle(6);
    const { sale: recorded } = await recordMotorcycleSale(sale(motorcycle.id), manager);
    await expect(
      db.motorcycleSale.update({ where: { id: recorded.id }, data: { amount: 1 } }),
    ).rejects.toThrow(/Money facts on a motorcycle_sales cannot change/);
  });
});

describe("a payout to a partner", () => {
  async function funded() {
    const partner = await createPartner();
    await recordContribution(
      {
        clientMutationId: mutationId(),
        date: addDays(today, -20),
        partnerId: partner.id,
        amount: 1_000_000,
        foreignAmount: null,
        foreignFees: null,
        reference: null,
        purpose: null,
      },
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );
    return partner;
  }

  function payout(partnerId: string, amount = 200_000) {
    return {
      clientMutationId: mutationId(),
      partnerId,
      date: addDays(today, -1),
      amount,
      account: "CASH" as const,
      reference: null,
      note: null,
    };
  }

  it("leaves the account, once, and reads as returned on the capital screen", async () => {
    const partner = await funded();
    const before = await capitalReport(today);
    const input = payout(partner.id);

    const first = await recordPayout(input, manager);
    const replay = await recordPayout(input, manager);

    expect(replay.alreadyRecorded).toBe(true);
    expect((await accountBalances()).cash).toBe(800_000);
    const after = await capitalReport(today);
    expect(after.distributedCapital).toBe(200_000);
    // Value moved to the partner, none lost.
    expect(after.returnRate).toBe(before.returnRate);
    expect(await db.ledgerEntry.findMany({ where: { payoutId: first.payout.id } })).toMatchObject([
      { kind: "PAYOUT", amount: -200_000 },
    ]);
  });

  it("shows beside each partner what they were paid, and a void puts the money back", async () => {
    const partner = await funded();
    const { payout: recorded } = await recordPayout(payout(partner.id, 150_000), manager);

    expect((await contributionsByPartner())[0]).toMatchObject({
      partnerId: partner.id,
      amount: 1_000_000,
      paidOut: 150_000,
    });

    await voidPayout(recorded.id, "paid twice", manager);
    expect((await accountBalances()).cash).toBe(1_000_000);
    expect((await contributionsByPartner())[0]?.paidOut).toBe(0);
  });

  it("is recorded once when the same request races itself", async () => {
    const partner = await funded();
    const input = payout(partner.id);
    const results = await Promise.all([recordPayout(input, manager), recordPayout(input, manager)]);
    expect(results.filter((result) => !result.alreadyRecorded)).toHaveLength(1);
    expect((await accountBalances()).cash).toBe(800_000);
  });

  it("refuses a replay of its id paid from another account", async () => {
    const partner = await funded();
    const input = payout(partner.id);
    await recordPayout(input, manager);
    await expect(
      recordPayout({ ...input, account: "MAINTENANCE_FUND" }, manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
  });
});

describe("the partner a payout or a contribution names", () => {
  const contribution = (partnerId: string) => ({
    clientMutationId: mutationId(),
    date: addDays(today, -2),
    partnerId,
    amount: 50_000,
  });
  const payout = (partnerId: string) => ({
    clientMutationId: mutationId(),
    partnerId,
    date: addDays(today, -1),
    amount: 10_000,
    account: "CASH" as const,
  });

  it("is a partner, never the manager's own account", async () => {
    await expect(recordContribution(contribution(managerId), manager)).rejects.toMatchObject({
      code: "INVALID_INPUT",
      messageKey: "contribution.notAPartner",
    });
    await expect(recordPayout(payout(managerId), manager)).rejects.toMatchObject({
      code: "INVALID_INPUT",
      messageKey: "payout.notAPartner",
    });
    expect(await db.ledgerEntry.count()).toBe(0);
  });

  it("may be a managing partner", async () => {
    const managing = await createManagingPartner();
    await recordContribution(contribution(managing.id), manager);
    await recordContribution(
      { ...contribution(managing.id), clientMutationId: mutationId(), amount: 100_000 },
      { id: managing.id, role: "MANAGER_PARTNER", fleetId: LEGACY_FLEET_ID },
    );
    await recordPayout(payout(managing.id), manager);
    expect(await db.contribution.count()).toBe(2);
    expect(await db.payout.count()).toBe(1);
  });

  it("is an active partner", async () => {
    const partner = await createPartner();
    await recordContribution(contribution(partner.id), manager);
    await db.user.update({ where: { id: partner.id }, data: { isActive: false } });

    await expect(recordContribution(contribution(partner.id), manager)).rejects.toMatchObject({
      messageKey: "contribution.notAPartner",
    });
    await expect(recordPayout(payout(partner.id), manager)).rejects.toMatchObject({
      messageKey: "payout.notAPartner",
    });
  });

  it("is someone who exists", async () => {
    await expect(recordPayout(payout(mutationId()), manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
      params: { what: "payout.partner" },
    });
  });

  it("still replays a contribution recorded before the partner's account was closed", async () => {
    const partner = await createPartner();
    const input = contribution(partner.id);
    await recordContribution(input, manager);
    await db.user.update({ where: { id: partner.id }, data: { isActive: false } });

    await expect(recordContribution(input, manager)).resolves.toMatchObject({
      alreadyRecorded: true,
    });
  });

  it("carries the foreign debit into a replay's identity", async () => {
    const partner = await createPartner();
    const input = { ...contribution(partner.id), foreignAmount: 7_500, foreignFees: 200 };
    await recordContribution(input, manager);

    await expect(recordContribution(input, manager)).resolves.toMatchObject({
      alreadyRecorded: true,
    });
    await expect(
      recordContribution({ ...input, foreignAmount: 9_000 }, manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
    await expect(
      recordContribution({ ...input, foreignAmount: null, foreignFees: null }, manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
  });
});

describe("listing payouts", () => {
  it("lists the live ones newest first, the voided ones when asked, and pages through each once", async () => {
    const partner = await createPartner("lister@test.local");
    await recordContribution(
      {
        clientMutationId: mutationId(),
        date: addDays(today, -2),
        partnerId: partner.id,
        amount: 90_000,
      },
      manager,
    );
    const paid: string[] = [];
    for (const amount of [1_000, 2_000, 3_000]) {
      const { payout } = await recordPayout(
        {
          clientMutationId: mutationId(),
          partnerId: partner.id,
          date: addDays(today, -1),
          amount,
          account: "CASH",
        },
        manager,
      );
      paid.push(payout.id);
    }
    await voidPayout(paid[0]!, "paid twice", manager);

    expect((await listPayouts({ limit: 10 })).map((row) => row.id)).toEqual([paid[2], paid[1]]);
    const all = await listPayouts({ limit: 10, includeVoided: true });
    expect(all.map((row) => row.id)).toEqual([...paid].reverse());
    const first = await listPayouts({ limit: 2, includeVoided: true });
    const rest = await listPayouts({ limit: 2, includeVoided: true, cursor: first.at(-1)!.id });
    expect([...first, ...rest].map((row) => row.id)).toEqual(all.map((row) => row.id));
    expect((await getPayout(paid[0]!)).voidReason).toBe("paid twice");
    await expect(getPayout(mutationId())).rejects.toMatchObject({
      params: { what: "payout.one" },
    });
  });
});
