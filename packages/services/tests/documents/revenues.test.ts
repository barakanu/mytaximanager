import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@mtm/domain/errors";
import { accountBalances } from "../../src/ledger/balances";
import { getRevenue, recordRevenue, voidRevenue } from "../../src/documents/revenues";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
} from "../support/helpers";
import { OPERATION, addDays, businessDayToDate, toBusinessDay } from "@mtm/domain";
import type { Actor } from "../../src/shared/actor";
import { clockAt, restoreClock } from "../support/clock";

/** A full day at the fleet's default target, split as the fleet splits it. */
const TARGET = OPERATION.defaultDailyTarget;
const SHARE = OPERATION.defaultMaintenanceShare;

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

describe("recording a day's takings", () => {
  it("writes the revenue and both ledger entries in one go", async () => {
    const motorcycle = await createMotorcycle();

    const { revenue, alreadyRecorded } = await recordRevenue(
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

    expect(alreadyRecorded).toBe(false);
    expect(revenue.cashShare).toBe(5000);
    expect(revenue.maintenanceShare).toBe(1000);

    const balances = await accountBalances();
    expect(balances).toEqual({ cash: TARGET - SHARE, maintenanceFund: SHARE, total: TARGET });
  });

  it("attributes the takings to the driver on duty that day", async () => {
    const motorcycle = await createMotorcycle();
    const driver = await createDriver();
    await db.assignment.create({
      data: {
        motorcycleId: motorcycle.id,
        driverId: driver.id,
        startsOn: businessDayToDate(toBusinessDay("2026-01-05")),
      },
    });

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

    expect(revenue.driver?.id).toBe(driver.id);
  });
});

describe("idempotence", () => {
  it("replaying the same request creates nothing new", async () => {
    // This is the property the whole offline design rests on: the device
    // retries until it gets an answer, and a retry must never double a day.
    const motorcycle = await createMotorcycle();
    const input = {
      clientMutationId: mutationId(),
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: TARGET,
      type: "FULL_DAY" as const,
      reason: null,
      note: null,
    };

    const first = await recordRevenue(input, manager);
    const second = await recordRevenue(input, manager);
    const third = await recordRevenue(input, manager);

    expect(first.alreadyRecorded).toBe(false);
    expect(second.alreadyRecorded).toBe(true);
    expect(third.alreadyRecorded).toBe(true);
    expect(second.revenue.id).toBe(first.revenue.id);

    expect(await db.revenue.count()).toBe(1);
    expect((await accountBalances()).total).toBe(TARGET);
  });

  /**
   * Three at once is not an exotic case: the offline queue replays, and a
   * flaky connection replays the replay.
   *
   * Two of the three reach the catch block, and there they violate *both*
   * unique indexes at once — `clientMutationId` and the one live revenue per
   * motorcycle per day. PostgreSQL reports whichever it checked first, and
   * that order changes when an index is rebuilt, as a column type change does.
   * So the recovery asks the question that settles it — is this request
   * already recorded? — rather than trusting which index complained.
   */
  it("survives concurrent replays of one request", async () => {
    const motorcycle = await createMotorcycle();
    const input = {
      clientMutationId: mutationId(),
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: TARGET,
      type: "FULL_DAY" as const,
      reason: null,
      note: null,
    };

    const outcomes = await Promise.allSettled([
      recordRevenue(input, manager),
      recordRevenue(input, manager),
      recordRevenue(input, manager),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(3);
    expect(await db.revenue.count()).toBe(1);
    expect((await accountBalances()).total).toBe(TARGET);
  });
});

describe("a second entry for the same day", () => {
  it("is refused, and hands back the row already there", async () => {
    const motorcycle = await createMotorcycle();
    const base = {
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: TARGET,
      type: "FULL_DAY" as const,
      reason: null,
      note: null,
    };

    await recordRevenue({ ...base, clientMutationId: mutationId() }, manager);

    // A different mutation id means a genuine second entry, not a replay. The
    // refusal names the amount already held, so a device that queued the
    // second one can show both figures side by side.
    const refusal = recordRevenue({ ...base, clientMutationId: mutationId() }, manager);
    await expect(refusal).rejects.toBeInstanceOf(AppError);
    await expect(refusal).rejects.toMatchObject({
      messageKey: "validation.revenueAlreadyRecorded",
      params: { number: motorcycle.number, recordedAmount: TARGET },
    });

    expect(await db.revenue.count()).toBe(1);
  });

  it("is refused without a figure beside it when the row it met is voided meanwhile", async () => {
    const motorcycle = await createMotorcycle();
    const base = {
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: TARGET,
      type: "FULL_DAY" as const,
      reason: null,
      note: null,
    };
    const { revenue: first } = await recordRevenue(
      { ...base, clientMutationId: mutationId() },
      manager,
    );

    // The one read the refusal makes, taken after the row it collided with
    // was voided by someone else: there is no live figure left to show.
    const lookup = db.revenue.findFirst.bind(db.revenue);
    const read = vi.spyOn(db.revenue, "findFirst").mockImplementationOnce((async (
      args: Parameters<typeof lookup>[0],
    ) => {
      await voidRevenue(first.id, "entered twice", manager);
      return lookup(args);
    }) as never);
    try {
      const refusal = await recordRevenue(
        { ...base, clientMutationId: mutationId() },
        manager,
      ).then(
        () => null,
        (error: unknown) => error,
      );
      expect(refusal).toMatchObject({
        messageKey: "validation.revenueAlreadyRecorded",
        params: { number: motorcycle.number },
      });
      expect((refusal as AppError).params).not.toHaveProperty("recordedAmount");
    } finally {
      read.mockRestore();
    }
  });

  it("is allowed again once the first has been voided", async () => {
    const motorcycle = await createMotorcycle();
    const base = {
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: TARGET,
      type: "FULL_DAY" as const,
      reason: null,
      note: null,
    };

    const first = await recordRevenue({ ...base, clientMutationId: mutationId() }, manager);
    await voidRevenue(first.revenue.id, "wrong amount", manager);

    const corrected = await recordRevenue(
      { ...base, clientMutationId: mutationId(), amount: 3000, type: "HALF_DAY", reason: "RAIN" },
      manager,
    );

    expect(corrected.alreadyRecorded).toBe(false);
    expect(await db.revenue.count({ where: { voidedAt: null } })).toBe(1);
  });
});

describe("voiding", () => {
  it("offsets the entries instead of deleting them", async () => {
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

    await voidRevenue(revenue.id, "recorded twice", manager);

    // Balance is back to nothing, but the history of both the mistake and the
    // correction is still there.
    expect((await accountBalances()).total).toBe(0);
    expect(await db.ledgerEntry.count()).toBe(4);
    expect(await db.ledgerEntry.count({ where: { kind: "REVERSAL" } })).toBe(2);

    const voided = await db.revenue.findUniqueOrThrow({ where: { id: revenue.id } });
    expect(voided.voidedAt).not.toBeNull();
    expect(voided.voidReason).toBe("recorded twice");
  });

  it("reads back with who voided it, like every other record", async () => {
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
    expect(revenue.voidedBy).toBeNull();

    await voidRevenue(revenue.id, "recorded twice", manager);

    const voided = await getRevenue(revenue.id);
    expect(voided.voidReason).toBe("recorded twice");
    expect(voided.voidedBy?.id).toBe(managerId);
  });

  it("refuses to void the same revenue twice", async () => {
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

    await voidRevenue(revenue.id, "first", manager);
    await expect(voidRevenue(revenue.id, "second", manager)).rejects.toBeInstanceOf(AppError);
  });
});

describe("a day the fleet has not reached", () => {
  it("is refused, whatever the device's clock says", async () => {
    const motorcycle = await createMotorcycle();

    // Far enough ahead that this stays a future date for as long as the code
    // exists, rather than a test that starts failing on a particular morning.
    await expect(
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: toBusinessDay("2099-01-02"),
          amount: TARGET,
          type: "FULL_DAY",
          reason: null,
          note: null,
        },
        manager,
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", messageKey: "validation.futureDate" });

    expect(await db.revenue.count()).toBe(0);
    expect(await db.ledgerEntry.count()).toBe(0);
  });

  it("still answers a replay of a request that was accepted earlier", async () => {
    // The guard sits after the idempotence check on purpose: a queued entry
    // that was accepted must keep replaying cleanly for ever, and a device
    // reconnecting has no way of knowing the day has since moved on.
    //
    // To prove the order, the replay has to arrive when the entry's date is
    // ahead of the clock — otherwise the guard passes either way. The clock is
    // put back to two days before the entry, which is what a server restored
    // onto a host with a wrong clock, or a replay through a fleet with a
    // different calendar, would look like to the guard.
    const motorcycle = await createMotorcycle();
    const other = await createMotorcycle({ number: 2 });
    const input = {
      clientMutationId: mutationId(),
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: TARGET,
      type: "FULL_DAY" as const,
      reason: null,
      note: null,
    };
    const first = await recordRevenue(input, manager);

    clockAt(new Date(`${addDays(DAY, -2)}T12:00:00Z`));
    try {
      // The clock took: the same day is now refused for a new entry…
      await expect(
        recordRevenue(
          { ...input, clientMutationId: mutationId(), motorcycleId: other.id },
          manager,
        ),
      ).rejects.toMatchObject({ messageKey: "validation.futureDate" });

      // …and the entry already accepted for it still replays.
      const replay = await recordRevenue(input, manager);
      expect(replay.alreadyRecorded).toBe(true);
      expect(replay.revenue.id).toBe(first.revenue.id);
    } finally {
      restoreClock();
    }
    expect(await db.revenue.count()).toBe(1);
  });
});

describe("input the domain refuses", () => {
  it("rejects a shortfall with no reason", async () => {
    const motorcycle = await createMotorcycle();
    await expect(
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: DAY,
          amount: 2500,
          type: "PARTIAL",
          reason: null,
          note: null,
        },
        manager,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.shortfallNeedsReason" });

    expect(await db.revenue.count()).toBe(0);
    expect(await db.ledgerEntry.count()).toBe(0);
  });

  it("asks no reason on the driver's day, which owes no target", async () => {
    // The seeded week makes Sunday the driver's (`seed-week.ts`).
    const sunday = addDays(DAY, -1);
    const motorcycle = await createMotorcycle();
    const recorded = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: sunday,
        amount: 2500,
        type: "PARTIAL",
        reason: null,
        note: null,
      },
      manager,
    );

    expect(recorded.revenue).toMatchObject({ amount: 2500, reason: null });
  });

  it("takes an agreed half day, exactly half the target, with no reason", async () => {
    const motorcycle = await createMotorcycle();
    const { revenue } = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 3000,
        type: "HALF_DAY",
        reason: null,
        note: null,
      },
      manager,
    );
    expect(revenue).toMatchObject({ type: "HALF_DAY", reason: null, cashShare: 3000 });
  });

  it("rejects an unknown motorcycle", async () => {
    await expect(
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: crypto.randomUUID(),
          date: DAY,
          amount: TARGET,
          type: "FULL_DAY",
          reason: null,
          note: null,
        },
        manager,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
