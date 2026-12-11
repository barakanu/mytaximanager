import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { recordContribution, correctContribution } from "../../src/documents/contributions";
import {
  recordMotorcycleSale,
  correctMotorcycleSale,
  voidMotorcycleSale,
} from "../../src/documents/sales";
import { recordPayout, correctPayout } from "../../src/documents/payouts";
import { recordAdjustment } from "../../src/ledger/movements";
import {
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  trailOf,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * Reverting capital and a sale: a partner's contribution, with the foreign
 * debit behind it, a payout, and the price a motorcycle was sold for.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

describe("reverting capital and sales", () => {
  it("restores a partner contribution under the same lineage", async () => {
    const partner = await createPartner();
    const { contribution } = await recordContribution(
      {
        clientMutationId: mutationId(),
        partnerId: partner.id,
        date: DAY,
        amount: 100_000,
        foreignAmount: 152_449,
        foreignFees: 500,
      },
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );
    expect(
      await db.contributionTransfer.findUnique({ where: { contributionId: contribution.id } }),
    ).toMatchObject({ amount: 152_449, fees: 500 });

    const { contribution: corrected } = await correctContribution(
      contribution.id,
      {
        clientMutationId: mutationId(),
        partnerId: partner.id,
        date: DAY,
        amount: 120_000,
        foreignAmount: 183_000,
        foreignFees: 700,
      },
      "bank credited more",
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );
    const history = await trailOf("Contribution", corrected.lineageId);
    const correctEvent = history.find((event) => event.action === "CORRECT")!;
    await revertChange(correctEvent.id, "statement was wrong", manager);

    const live = await db.contribution.findFirstOrThrow({
      where: { lineageId: corrected.lineageId, voidedAt: null },
      include: { transfer: true },
    });
    expect(live.amount).toBe(100_000);
    expect(live.transfer).toMatchObject({ amount: 152_449, fees: 500 });
  });

  it("restores a motorcycle sale under the same lineage", async () => {
    const motorcycle = await createMotorcycle({ number: 3, purchasePrice: 500_000 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(DAY) },
    });
    const { sale } = await recordMotorcycleSale(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 300_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    const { sale: corrected } = await correctMotorcycleSale(
      sale.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 320_000,
        account: "CASH",
        note: null,
      },
      "buyer paid more",
      manager,
    );
    const history = await trailOf("Sale", corrected.lineageId);
    const correctEvent = history.find((event) => event.action === "CORRECT")!;
    await revertChange(correctEvent.id, "three hundred was agreed", manager);

    const live = await db.motorcycleSale.findFirstOrThrow({
      where: { lineageId: corrected.lineageId, voidedAt: null },
    });
    expect(live.amount).toBe(300_000);
  });

  it("refuses with a key to restore a sale once another one stands", async () => {
    const motorcycle = await createMotorcycle({ number: 3, purchasePrice: 500_000 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(DAY) },
    });
    const sell = (amount: number) =>
      recordMotorcycleSale(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: DAY,
          amount,
          account: "CASH",
          note: null,
        },
        manager,
      );
    const { sale } = await sell(300_000);
    await voidMotorcycleSale(sale.id, "typed on the wrong day", manager);
    await sell(310_000);

    const voided = (await trailOf("Sale", sale.lineageId)).find(
      (event) => event.action === "VOID",
    )!;
    await expect(revertChange(voided.id, "the first was right", manager)).rejects.toMatchObject({
      messageKey: "sale.alreadyRecorded",
    });
  });

  it("restores a partner payout under the same lineage", async () => {
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 500_000,
        reason: "float",
      },
      manager,
    );
    const partner = await createPartner("payout@test.local");
    const { payout } = await recordPayout(
      {
        clientMutationId: mutationId(),
        partnerId: partner.id,
        date: DAY,
        amount: 50_000,
        account: "CASH",
      },
      manager,
    );
    const { payout: corrected } = await correctPayout(
      payout.id,
      {
        clientMutationId: mutationId(),
        partnerId: partner.id,
        date: DAY,
        amount: 60_000,
        account: "CASH",
      },
      "wrong share",
      manager,
    );
    const history = await trailOf("Payout", corrected.lineageId);
    const correctEvent = history.find((event) => event.action === "CORRECT")!;
    await revertChange(correctEvent.id, "fifty was the share", manager);

    const live = await db.payout.findFirstOrThrow({
      where: { lineageId: corrected.lineageId, voidedAt: null },
    });
    expect(live.amount).toBe(50_000);
  });
});
