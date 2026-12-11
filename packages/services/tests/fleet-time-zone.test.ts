import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  OPERATION,
  addDays,
  businessDayOf,
  businessDayToDate,
  dateToBusinessDay,
  toBusinessDay,
} from "@mtm/domain";
import { recordContribution, voidContribution } from "../src/documents/contributions";
import { createDebt } from "../src/documents/debts";
import { recordRepayment, voidRepayment } from "../src/documents/repayments";
import { recordExpense, voidExpense } from "../src/documents/expenses";
import { recordTransfer, voidLedgerGroup } from "../src/ledger/movements";
import { profitabilityReport } from "../src/reporting/profitability";
import { voidRevenue } from "../src/documents/revenues";
import {
  assertNotInTheFuture,
  correctionMoment,
  currentBusinessDay,
  operatingTerms,
} from "../src/shared/terms";
import {
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  takings,
} from "./support/helpers";
import type { Actor } from "../src/shared/actor";
import { clockAt, restoreClock } from "./support/clock";

/**
 * The fleet's calendar, at the hour it disagrees with every other one.
 *
 * A business day is the date where the fleet operates. For most of the day that
 * is also the date in UTC and on the server, which is exactly why a mistake here
 * survives every test run at a sensible hour: it only shows in the hour around
 * the fleet's midnight, when a payment handed over at dusk lands on the wrong
 * day, a void made just after midnight dates its reversal yesterday, or a report
 * "as of" last night moves.
 *
 * So the clock is set to thirty minutes either side of the fleet's midnight, and
 * the server's own zone is set somewhere else again. Nothing here names the
 * fleet's zone: the instants are derived from `OPERATION.timeZone`, so the file
 * keeps meaning the same thing for whichever fleet it is compiled for.
 */

const ZONE = OPERATION.timeZone;
/** A past Monday, far enough back to stay in the past. */
const FLEET_DAY = toBusinessDay("2026-09-07");
const EVE = addDays(FLEET_DAY, -1);

/** Minutes the zone is ahead of UTC at an instant (negative when behind). */
function offsetMinutes(zone: string, instant: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  const wallClock = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
  );
  return Math.round((wallClock - Math.floor(instant.getTime() / 60_000) * 60_000) / 60_000);
}

/** The instant the fleet's calendar turns to `day`. */
function fleetMidnight(day: string): Date {
  const utcMidnight = Date.parse(`${day}T00:00:00Z`);
  let instant = utcMidnight - offsetMinutes(ZONE, new Date(utcMidnight)) * 60_000;
  // Once more, in case the first guess straddled a change of offset.
  instant = utcMidnight - offsetMinutes(ZONE, new Date(instant)) * 60_000;
  return new Date(instant);
}

const MIDNIGHT = fleetMidnight(FLEET_DAY);
/** Thirty minutes into FLEET_DAY, where the fleet is. */
const JUST_AFTER = new Date(MIDNIGHT.getTime() + 30 * 60_000);
/** Thirty minutes before it: still EVE, where the fleet is. */
const JUST_BEFORE = new Date(MIDNIGHT.getTime() - 30 * 60_000);

const utcDay = (instant: Date) => instant.toISOString().slice(0, 10);

/**
 * Server zones on either side of the fleet and of UTC: the process's own
 * calendar must never be the one a date is read from.
 */
const SERVER_ZONES = ["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago"] as const;

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

describe("the instants this file tests at", () => {
  it("straddle the fleet's midnight", () => {
    expect(businessDayOf(JUST_AFTER, ZONE)).toBe(FLEET_DAY);
    expect(businessDayOf(JUST_BEFORE, ZONE)).toBe(EVE);
  });

  it("include one where UTC names a different day from the fleet, unless the fleet keeps UTC", () => {
    const disagreements = [utcDay(JUST_AFTER) !== FLEET_DAY, utcDay(JUST_BEFORE) !== EVE].filter(
      Boolean,
    ).length;
    expect(disagreements).toBe(offsetMinutes(ZONE, MIDNIGHT) === 0 ? 0 : 1);
  });
});

describe.each(SERVER_ZONES)("with the server's own clock in %s", (serverZone) => {
  beforeEach(() => {
    // Restored after each test with every other stubbed variable
    // (`tests/support/reset-module-state.ts`).
    vi.stubEnv("TZ", serverZone);
  });

  describe("today", () => {
    it("is the fleet's date on either side of its midnight", async () => {
      clockAt(JUST_AFTER);
      expect(await currentBusinessDay()).toBe(FLEET_DAY);
      expect(correctionMoment(await operatingTerms()).day).toBe(FLEET_DAY);

      clockAt(JUST_BEFORE);
      expect(await currentBusinessDay()).toBe(EVE);
      expect(correctionMoment(await operatingTerms()).day).toBe(EVE);
    });

    it("gives a correction one instant and that instant's fleet day", async () => {
      clockAt(JUST_AFTER);
      const { at, day } = correctionMoment(await operatingTerms());

      expect(Math.abs(at.getTime() - JUST_AFTER.getTime())).toBeLessThan(60_000);
      expect(day).toBe(businessDayOf(at, ZONE));
    });
  });

  describe("a date the fleet has not reached", () => {
    it("accepts the fleet's new day as soon as it starts, whatever UTC says", async () => {
      clockAt(JUST_AFTER);
      const motorcycle = await createMotorcycle();

      const today = await currentBusinessDay();
      expect(() => assertNotInTheFuture(FLEET_DAY, today)).not.toThrow();
      const revenue = await takings(manager, motorcycle.id, FLEET_DAY);

      expect(dateToBusinessDay(revenue.date)).toBe(FLEET_DAY);
    });

    it("refuses the day after, naming the fleet's today", async () => {
      clockAt(JUST_AFTER);
      const motorcycle = await createMotorcycle();

      await expect(takings(manager, motorcycle.id, addDays(FLEET_DAY, 1))).rejects.toMatchObject({
        code: "INVALID_INPUT",
        messageKey: "validation.futureDate",
        params: { day: FLEET_DAY },
      });
      expect(await db.revenue.count()).toBe(0);
    });

    it("refuses the fleet's next day until it has started, whatever UTC says", async () => {
      clockAt(JUST_BEFORE);
      const motorcycle = await createMotorcycle();

      await expect(
        recordExpense(
          {
            clientMutationId: mutationId(),
            date: FLEET_DAY,
            category: "FUEL",
            amount: 2_500,
            account: "CASH",
            motorcycleId: motorcycle.id,
            description: "Fuel",
            supplier: null,
          },
          manager,
        ),
      ).rejects.toMatchObject({ messageKey: "validation.futureDate", params: { day: EVE } });
      await expect(takings(manager, motorcycle.id, EVE)).resolves.toBeDefined();
      expect(await db.ledgerEntry.count({ where: { date: businessDayToDate(FLEET_DAY) } })).toBe(0);
    });
  });

  describe("a void made just after the fleet's midnight", () => {
    /**
     * Each kind of record, recorded on the eve and voided thirty minutes into
     * the fleet's next day. The reversing lines and `voidedAt` are written from
     * one instant, so they must name the same fleet day — the new one.
     */
    it.each([
      [
        "revenue",
        async () => {
          const motorcycle = await createMotorcycle();
          const revenue = await takings(manager, motorcycle.id, EVE);
          return {
            where: { revenueId: revenue.id },
            voidIt: async () => {
              await voidRevenue(revenue.id, "wrong motorcycle", manager);
              return (await db.revenue.findUniqueOrThrow({ where: { id: revenue.id } })).voidedAt;
            },
          };
        },
      ],
      [
        "expense",
        async () => {
          const { expense } = await recordExpense(
            {
              clientMutationId: mutationId(),
              date: EVE,
              category: "FUEL",
              amount: 2_500,
              account: "CASH",
              description: "Fuel",
              supplier: null,
            },
            manager,
          );
          return {
            where: { expenseId: expense.id },
            voidIt: async () => {
              await voidExpense(expense.id, "twice", manager);
              return (await db.expense.findUniqueOrThrow({ where: { id: expense.id } })).voidedAt;
            },
          };
        },
      ],
      [
        "contribution",
        async () => {
          const partner = await createPartner();
          const { contribution } = await recordContribution(
            { clientMutationId: mutationId(), date: EVE, partnerId: partner.id, amount: 100_000 },
            { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
          );
          return {
            where: { contributionId: contribution.id },
            voidIt: async () => {
              await voidContribution(contribution.id, "bounced", {
                id: managerId,
                role: "MANAGER",
                fleetId: LEGACY_FLEET_ID,
              });
              return (await db.contribution.findUniqueOrThrow({ where: { id: contribution.id } }))
                .voidedAt;
            },
          };
        },
      ],
      [
        "repayment",
        async () => {
          const { debt } = await createDebt(
            {
              clientMutationId: mutationId(),
              type: "SUPPLIER",
              counterparty: "Pièces Torricelli",
              initialAmount: 50_000,
              contractedOn: addDays(EVE, -10),
            },
            manager,
          );
          await recordRepayment(
            {
              clientMutationId: mutationId(),
              debtId: debt.id,
              date: EVE,
              amount: 10_000,
              account: "CASH",
              note: null,
            },
            manager,
          );
          const repayment = await db.repayment.findFirstOrThrow({ where: { debtId: debt.id } });
          return {
            where: { repaymentId: repayment.id },
            voidIt: async () => {
              await voidRepayment(repayment.id, "counted twice", manager);
              return (await db.repayment.findUniqueOrThrow({ where: { id: repayment.id } }))
                .voidedAt;
            },
          };
        },
      ],
    ])("dates a %s's reversal and its voidedAt on the new day", async (_kind, arrange) => {
      const { where, voidIt } = await arrange();

      clockAt(JUST_AFTER);
      const voidedAt = await voidIt();

      const reversals = await db.ledgerEntry.findMany({
        where: { ...where, reversesId: { not: null } },
      });
      expect(reversals.length).toBeGreaterThan(0);
      expect(voidedAt).not.toBeNull();
      expect(businessDayOf(voidedAt!, ZONE)).toBe(FLEET_DAY);
      for (const reversal of reversals) {
        expect(dateToBusinessDay(reversal.date)).toBe(FLEET_DAY);
      }
    });

    it("dates a transfer's reversal on the new day", async () => {
      const { groupId } = await recordTransfer(
        {
          clientMutationId: mutationId(),
          date: EVE,
          amount: 10_000,
          from: "CASH",
          to: "MAINTENANCE_FUND",
          label: "Top-up",
        },
        manager,
      );

      clockAt(JUST_AFTER);
      await voidLedgerGroup(groupId, "wrong account", manager);

      const reversals = await db.ledgerEntry.findMany({ where: { kind: "REVERSAL" } });
      expect(reversals.map((entry) => dateToBusinessDay(entry.date))).toEqual([
        FLEET_DAY,
        FLEET_DAY,
      ]);
    });

    it("can void takings recorded for the new day in its first minutes", async () => {
      // Reversal and original on the same fleet day. Read from UTC in a fleet
      // ahead of it, the reversal would be dated the day before its original,
      // which the database refuses.
      clockAt(JUST_AFTER);
      const motorcycle = await createMotorcycle();
      const revenue = await takings(manager, motorcycle.id, FLEET_DAY);

      await voidRevenue(revenue.id, "wrong motorcycle", manager);
      const voided = await db.revenue.findUniqueOrThrow({ where: { id: revenue.id } });

      expect(businessDayOf(voided.voidedAt!, ZONE)).toBe(FLEET_DAY);
      const reversal = await db.ledgerEntry.findFirstOrThrow({
        where: { revenueId: revenue.id, reversesId: { not: null } },
      });
      expect(dateToBusinessDay(reversal.date)).toBe(FLEET_DAY);
    });
  });

  describe("profitability as of a day", () => {
    it("still counts on the eve what was voided just after the fleet's midnight", async () => {
      const motorcycle = await createMotorcycle();
      // Written on the eve itself: an "as of" figure counts what was written by then.
      clockAt(new Date(JUST_BEFORE.getTime() - 6 * 3_600_000));
      const revenue = await takings(manager, motorcycle.id, EVE);

      clockAt(JUST_AFTER);
      await voidRevenue(revenue.id, "wrong motorcycle", manager);
      restoreClock();

      // Voided on FLEET_DAY in the fleet's calendar: live at the end of the eve.
      const [asOfEve] = await profitabilityReport(EVE);
      const [asOfDay] = await profitabilityReport(FLEET_DAY);
      expect(asOfEve?.cumulativeRevenue).toBe(6_000);
      expect(asOfDay?.cumulativeRevenue).toBe(0);
    });

    it("no longer counts on the eve what was voided just before the fleet's midnight", async () => {
      const motorcycle = await createMotorcycle();
      // Written the day before the eve, so it stood at the end of that day.
      clockAt(new Date(JUST_BEFORE.getTime() - 30 * 3_600_000));
      const revenue = await takings(manager, motorcycle.id, addDays(EVE, -1));
      await recordExpense(
        {
          clientMutationId: mutationId(),
          date: addDays(EVE, -1),
          category: "REPAIR",
          amount: 4_000,
          account: "CASH",
          motorcycleId: motorcycle.id,
          description: "Brake pads",
          supplier: null,
        },
        manager,
      );
      const repair = await db.expense.findFirstOrThrow({ where: { motorcycleId: motorcycle.id } });

      clockAt(JUST_BEFORE);
      await voidRevenue(revenue.id, "wrong motorcycle", manager);
      await voidExpense(repair.id, "belongs to another motorcycle", manager);
      restoreClock();

      // Voided on EVE in the fleet's calendar: gone by the end of it, there
      // the day before.
      const [asOfEve] = await profitabilityReport(EVE);
      const [dayBefore] = await profitabilityReport(addDays(EVE, -1));
      expect(asOfEve?.cumulativeRevenue).toBe(0);
      expect(asOfEve?.operatingCosts).toBe(0);
      expect(dayBefore?.cumulativeRevenue).toBe(6_000);
      expect(dayBefore?.operatingCosts).toBe(4_000);
    });
  });
});
