import { beforeEach, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID, type Prisma, isUniqueViolation } from "@mtm/database";
import { OPERATION, businessDayToDate, toBusinessDay, type BusinessDay } from "@mtm/domain";
import { expectRefusedBy, refusedBy, triggersOn } from "../support/catalogue";
import {
  asOwner,
  createManager,
  createManagingPartner,
  createMotorcycle,
  createPartner,
  db,
  literal,
  resetDatabase,
  writtenContribution,
} from "../support/helpers";

/** A full day at the fleet's default target. */
const TARGET = OPERATION.defaultDailyTarget;

/**
 * What a cash count, a partner's money, a sale and a revenue's split may say.
 * Refused at the database, with no service in the way.
 */
beforeEach(resetDatabase);

describe("a count says what was counted, against what, and why", () => {
  const day = businessDayToDate(toBusinessDay("2026-09-07"));

  /** A count 1 000 over empty books, as a service would write it, but for `overrides`. */
  const countRow = (overrides: Partial<Prisma.CashCountUncheckedCreateInput> = {}) =>
    ({
      date: day,
      account: "CASH",
      countedAmount: 1_000,
      bookBalance: 0,
      variance: 1_000,
      note: "counted",
      clientMutationId: crypto.randomUUID(),
      ...overrides,
    }) satisfies Prisma.CashCountUncheckedCreateInput;

  const gapLine = (cashCountId: string, overrides: Partial<Prisma.LedgerEntryCreateManyInput>) =>
    ({
      account: "CASH",
      amount: 1_000,
      date: day,
      kind: "ADJUSTMENT",
      note: "counted",
      cashCountId,
      ...overrides,
    }) satisfies Prisma.LedgerEntryCreateManyInput;

  /** A count and whatever lines `lines` writes for it, in one transaction. */
  function countWith(lines: (cashCountId: string) => Prisma.LedgerEntryCreateManyInput[]) {
    return db.$transaction(async (tx) => {
      const count = await tx.cashCount.create({ data: countRow() });
      const data = lines(count.id);
      if (data.length > 0) await tx.ledgerEntry.createMany({ data });
      return count;
    });
  }

  it("accepts the count and the one line a service would write", async () => {
    await expect(countWith((id) => [gapLine(id, {})])).resolves.toBeTruthy();
  });

  it("refuses a figure below zero, a gap that is not the arithmetic, a gap with no reason", async () => {
    await expectRefusedBy(
      db.cashCount.create({ data: countRow({ countedAmount: -1, variance: -1 }) }),
      "cash_counts_counted_not_negative",
    );
    await expectRefusedBy(
      db.cashCount.create({ data: countRow({ variance: 900 }) }),
      "cash_counts_variance_is_the_gap",
    );
    const unexplained = await refusedBy("cash_counts_gap_is_explained");
    for (const note of [null, "   "]) {
      await expect(db.cashCount.create({ data: countRow({ note }) })).rejects.toThrow(unexplained);
    }
    expect(await db.cashCount.count()).toBe(0);
  });

  it("refuses an adjustment that names a count and a group, or neither", async () => {
    await expect(
      countWith((id) => [gapLine(id, { groupId: crypto.randomUUID() })]),
    ).rejects.toThrow(/ledger_entries_kind_has_its_shape/);
    await expect(
      db.ledgerEntry.create({
        data: { account: "CASH", amount: 1_000, date: day, kind: "ADJUSTMENT", note: "counted" },
      }),
    ).rejects.toThrow(/ledger_entries_kind_has_its_shape/);
  });

  /** The same line, written by the owner: a raw INSERT, on the day `gapLine` posts on. */
  const ownersLine = (cashCountId: string, account = "CASH", amount = 1_000) =>
    `INSERT INTO ledger_entries (id, account, amount, date, kind, note, "cashCountId")
     VALUES (gen_random_uuid(), ${literal(account)}, ${amount}, DATE '2026-09-07',
             'ADJUSTMENT', 'counted', ${literal(cashCountId)})`;

  /** Voids a count as a void is made: its standing lines reversed, in the same transaction. */
  async function voided(cashCountId: string, voidedById: string): Promise<void> {
    await db.$transaction(async (tx) => {
      const standing = await tx.ledgerEntry.findMany({
        where: { cashCountId, reversesId: null },
      });
      for (const line of standing) {
        await tx.ledgerEntry.create({
          data: {
            account: line.account,
            amount: -line.amount,
            date: line.date,
            kind: "REVERSAL",
            reversesId: line.id,
            cashCountId,
          },
        });
      }
      await tx.cashCount.update({
        where: { id: cashCountId },
        data: { voidedAt: new Date(), voidedById, voidReason: "counted the wrong box" },
      });
    });
  }

  it("is the trigger every record's line meets, which a count's line now meets too", async () => {
    const [tally] = (await triggersOn(["ledger_entries"])).filter(
      (trigger) => trigger.name === "ledger_entries_tally_with_their_record",
    );
    expect(tally).toMatchObject({
      function: "check_ledger_line_matches_its_record",
      enabled: true,
      deferred: false,
    });
  });

  it("judges the line as it is posted: its account, its gap, its day, its reason", async () => {
    // Each but the second adds up to the gap, so the count's own check at
    // commit would have to find it; the line's trigger refuses it first.
    const strays: readonly (readonly [Partial<Prisma.LedgerEntryCreateManyInput>, RegExp])[] = [
      [{ account: "MAINTENANCE_FUND" }, /carries its record's amount and account/],
      [{ amount: 900 }, /carries its record's amount and account/],
      [{ date: businessDayToDate(toBusinessDay("2026-09-08")) }, /is about its record's own day/],
      [{ note: "another reason" }, /gives the reason its count gives/],
    ];
    for (const [stray, refusal] of strays) {
      await expect(countWith((id) => [gapLine(id, stray)])).rejects.toThrow(refusal);
    }
    // Its owner meets the same trigger, the count and its line in one transaction.
    const id = crypto.randomUUID();
    await expect(
      asOwner(
        `INSERT INTO cash_counts
           (id, "fleetId", date, account, "countedAmount", "bookBalance", variance, note, "clientMutationId")
         VALUES (${literal(id)}, ${literal(LEGACY_FLEET_ID)}, DATE '2026-09-07', 'CASH', 1000, 0, 1000, 'counted',
                 ${literal(crypto.randomUUID())});
         ${ownersLine(id, "MAINTENANCE_FUND")}`,
      ),
    ).rejects.toThrow(/carries its record's amount and account/);
    // And a gap that was not posted at all is still the count's to refuse, at commit.
    await expect(countWith(() => [])).rejects.toThrow(
      /must be posted to the ledger in the same transaction/,
    );
    expect(await db.cashCount.count()).toBe(0);
    expect(await db.ledgerEntry.count()).toBe(0);
  });

  it("takes no line for a count that matched: with it, or once it is committed", async () => {
    const matched = () => countRow({ countedAmount: 0, variance: 0, note: null });
    const noLine = /A cash count that matches the books posts no line/;
    await expect(
      db.$transaction(async (tx) => {
        const count = await tx.cashCount.create({ data: matched() });
        await tx.ledgerEntry.create({ data: gapLine(count.id, { amount: 500 }) });
      }),
    ).rejects.toThrow(noLine);

    // Committed with no line, as a match is. Any amount, either account, any
    // day: before, nothing judged a line added afterwards.
    const count = await db.cashCount.create({ data: matched() });
    await expect(
      db.ledgerEntry.create({
        data: gapLine(count.id, {
          account: "MAINTENANCE_FUND",
          amount: 4_321,
          date: businessDayToDate(toBusinessDay("2026-09-09")),
          note: "nothing to do with the count",
        }),
      }),
    ).rejects.toThrow(noLine);
    await expect(asOwner(ownersLine(count.id))).rejects.toThrow(noLine);
    expect(await db.ledgerEntry.count()).toBe(0);
  });

  it("takes no line against a voided count, one that matched or one that posted its gap", async () => {
    const manager = await createManager();
    const matched = await db.cashCount.create({
      data: countRow({ countedAmount: 0, variance: 0, note: null }),
    });
    await voided(matched.id, manager.id);
    const short = await countWith((id) => [gapLine(id, {})]);
    await voided(short.id, manager.id);
    const lines = await db.ledgerEntry.count();

    const refusal = /An? ADJUSTMENT line cannot be posted against a voided record/;
    for (const count of [matched, short]) {
      await expect(db.ledgerEntry.create({ data: gapLine(count.id, {}) })).rejects.toThrow(refusal);
      await expect(asOwner(ownersLine(count.id))).rejects.toThrow(refusal);
    }
    expect(await db.ledgerEntry.count()).toBe(lines);
  });

  it("still takes a voided count's reversal, and its successor's gap in the same transaction", async () => {
    const manager = await createManager();
    const first = await countWith((id) => [gapLine(id, {})]);

    // A correction, as the services write one: the gap reversed, the count
    // voided, its successor and the successor's gap, all at once.
    const successor = await db.$transaction(async (tx) => {
      const gap = await tx.ledgerEntry.findFirstOrThrow({ where: { cashCountId: first.id } });
      await tx.ledgerEntry.create({
        data: {
          account: gap.account,
          amount: -gap.amount,
          date: day,
          kind: "REVERSAL",
          reversesId: gap.id,
          cashCountId: first.id,
        },
      });
      await tx.cashCount.update({
        where: { id: first.id },
        data: { voidedAt: new Date(), voidedById: manager.id, voidReason: "recounted" },
      });
      const next = await tx.cashCount.create({
        data: countRow({
          countedAmount: 400,
          variance: 400,
          correctsId: first.id,
          lineageId: first.lineageId,
        }),
      });
      await tx.ledgerEntry.create({ data: gapLine(next.id, { amount: 400 }) });
      return next;
    });

    const posted = await db.ledgerEntry.findMany({
      where: { cashCountId: { in: [first.id, successor.id] } },
      select: { kind: true, amount: true },
      orderBy: { amount: "asc" },
    });
    expect(posted).toEqual([
      { kind: "REVERSAL", amount: -1_000 },
      { kind: "ADJUSTMENT", amount: 400 },
      { kind: "ADJUSTMENT", amount: 1_000 },
    ]);
  });

  it("refuses a second live count of one account on one day", async () => {
    await countWith((id) => [gapLine(id, {})]);
    await refusedBy("cash_counts_one_live_per_account_day");
    const error: unknown = await countWith((id) => [gapLine(id, {})]).catch(
      (thrown: unknown) => thrown,
    );
    expect(isUniqueViolation(error, "cash_counts_one_live_per_account_day")).toBe(true);
  });
});

describe("money in a partner's name, and a motorcycle's sale", () => {
  const day = businessDayToDate(toBusinessDay("2026-09-07"));

  it("refuses a contribution or a payout naming anyone but an active partner", async () => {
    const manager = await createManager();
    const payout = (partnerId: string) =>
      db.$transaction(async (tx) => {
        const row = await tx.payout.create({
          data: {
            partnerId,
            date: day,
            amount: 1_000,
            account: "CASH",
            clientMutationId: crypto.randomUUID(),
          },
        });
        await tx.ledgerEntry.create({
          data: { account: "CASH", amount: -1_000, date: day, kind: "PAYOUT", payoutId: row.id },
        });
      });

    await expect(payout(manager.id)).rejects.toThrow(/names an active partner/);
    await expect(writtenContribution({ partnerId: manager.id })).rejects.toThrow(
      /names an active partner/,
    );

    const partner = await createPartner();
    await payout(partner.id);
    await db.user.update({ where: { id: partner.id }, data: { isActive: false } });
    await expect(payout(partner.id)).rejects.toThrow(/names an active partner/);
  });

  it("accepts a contribution and a payout naming an active managing partner", async () => {
    const managingPartner = await createManagingPartner();
    await writtenContribution({ partnerId: managingPartner.id });
    await db.$transaction(async (tx) => {
      const row = await tx.payout.create({
        data: {
          partnerId: managingPartner.id,
          date: day,
          amount: 1_000,
          account: "CASH",
          clientMutationId: crypto.randomUUID(),
        },
      });
      await tx.ledgerEntry.create({
        data: { account: "CASH", amount: -1_000, date: day, kind: "PAYOUT", payoutId: row.id },
      });
    });
  });

  it("keeps a payout's reference and note as they were written", async () => {
    const partner = await createPartner();
    const row = await db.$transaction(async (tx) => {
      const created = await tx.payout.create({
        data: {
          partnerId: partner.id,
          date: day,
          amount: 1_000,
          account: "CASH",
          reference: "PAY-1",
          note: "June share",
          clientMutationId: crypto.randomUUID(),
        },
      });
      await tx.ledgerEntry.create({
        data: { account: "CASH", amount: -1_000, date: day, kind: "PAYOUT", payoutId: created.id },
      });
      return created;
    });

    for (const data of [{ reference: "PAY-2" }, { note: "July share" }]) {
      await expect(db.payout.update({ where: { id: row.id }, data })).rejects.toThrow(
        /Money facts on a payouts cannot change/,
      );
    }
  });

  it("sells only a motorcycle marked sold, from the day it left, and keeps it sold", async () => {
    const motorcycle = await createMotorcycle();
    const sale = (date: BusinessDay) =>
      db.$transaction(async (tx) => {
        const row = await tx.motorcycleSale.create({
          data: {
            motorcycleId: motorcycle.id,
            date: businessDayToDate(date),
            amount: 200_000,
            account: "CASH",
            clientMutationId: crypto.randomUUID(),
          },
        });
        await tx.ledgerEntry.create({
          data: {
            account: "CASH",
            amount: 200_000,
            date: businessDayToDate(date),
            kind: "SALE",
            saleId: row.id,
          },
        });
      });

    await expect(sale(toBusinessDay("2026-09-07"))).rejects.toThrow(/motorcycle marked sold/);
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(toBusinessDay("2026-09-05")) },
    });
    await expect(sale(toBusinessDay("2026-09-04"))).rejects.toThrow(/motorcycle marked sold/);
    await sale(toBusinessDay("2026-09-07"));

    await expect(
      db.motorcycle.update({
        where: { id: motorcycle.id },
        data: { status: "ACTIVE", leftServiceOn: null },
      }),
    ).rejects.toThrow(/stays sold/);
    await expect(
      db.motorcycle.update({
        where: { id: motorcycle.id },
        data: { leftServiceOn: businessDayToDate(toBusinessDay("2026-09-08")) },
      }),
    ).rejects.toThrow(/stays sold/);
    await expect(
      db.motorcycle.update({ where: { id: motorcycle.id }, data: { notes: "papers handed over" } }),
    ).resolves.toBeTruthy();
  });
});

describe("a revenue's split must add back up", () => {
  it("refuses a split that does not reconstruct the amount", async () => {
    const motorcycle = await createMotorcycle();
    await expectRefusedBy(
      db.revenue.create({
        data: {
          date: businessDayToDate(toBusinessDay("2026-09-07")),
          motorcycleId: motorcycle.id,
          amount: TARGET,
          type: "FULL_DAY",
          target: TARGET,
          cashShare: TARGET,
          // One more than the amount: a unit would appear from nowhere.
          maintenanceShare: 1,
          clientMutationId: crypto.randomUUID(),
        },
      }),
      "revenues_split_adds_up",
    );
  });

  it("refuses a day recorded as having no revenue but carrying an amount", async () => {
    const motorcycle = await createMotorcycle();
    await expectRefusedBy(
      db.revenue.create({
        data: {
          date: businessDayToDate(toBusinessDay("2026-09-07")),
          motorcycleId: motorcycle.id,
          amount: 3000,
          type: "NONE",
          target: TARGET,
          reason: "RAIN",
          cashShare: 3000,
          maintenanceShare: 0,
          clientMutationId: crypto.randomUUID(),
        },
      }),
      "revenues_none_is_coherent",
    );
  });

  it("refuses a day with no revenue and no reason", async () => {
    const motorcycle = await createMotorcycle();
    await expectRefusedBy(
      db.revenue.create({
        data: {
          date: businessDayToDate(toBusinessDay("2026-09-07")),
          motorcycleId: motorcycle.id,
          amount: 0,
          type: "NONE",
          target: TARGET,
          cashShare: 0,
          maintenanceShare: 0,
          clientMutationId: crypto.randomUUID(),
        },
      }),
      "revenues_none_is_coherent",
    );
  });
});
