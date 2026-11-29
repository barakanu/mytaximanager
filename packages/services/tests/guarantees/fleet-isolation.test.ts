import { beforeEach, describe, expect, it } from "vitest";
import type { AsyncLocalStorage } from "node:async_hooks";
import { LEGACY_FLEET_ID, createPrismaClient, runWithFleet } from "@mtm/database";
import {
  type DraftLedgerEntry,
  OPERATION,
  businessDayToDate,
  draftRevenueEntries,
  toBusinessDay,
} from "@mtm/domain";
import { asOwner, createManager, createUser, db, literal, resetDatabase } from "../support/helpers";

const OTHER_FLEET_ID = "00000000-0000-7000-8000-000000000002";
const REVENUE_DAY = toBusinessDay("2026-01-05");

function lineFor(fleetId: string, draft: DraftLedgerEntry) {
  return {
    fleetId,
    account: draft.account,
    amount: draft.amount,
    date: businessDayToDate(draft.date),
    kind: draft.kind,
    note: draft.note ?? null,
    groupId: draft.groupId ?? null,
    reversesId: draft.reversesId ?? null,
    revenueId: draft.revenueId ?? null,
    expenseId: draft.expenseId ?? null,
    contributionId: draft.contributionId ?? null,
    repaymentId: draft.repaymentId ?? null,
    debtId: draft.debtId ?? null,
    saleId: draft.saleId ?? null,
    payoutId: draft.payoutId ?? null,
  };
}

beforeEach(resetDatabase);

/**
 * Runs `work` as a request that names no fleet and nobody: outside both
 * stores, as a visitor's request is, or one whose context was lost.
 */
function outsideAnyTenant<T>(work: () => T): T {
  const stores = globalThis as {
    __mtmFleetAls?: AsyncLocalStorage<string>;
    __mtmActorAls?: AsyncLocalStorage<string>;
  };
  const withoutActor = () => (stores.__mtmActorAls ? stores.__mtmActorAls.exit(work) : work());
  return stores.__mtmFleetAls ? stores.__mtmFleetAls.exit(withoutActor) : withoutActor();
}

/** A motorcycle of `fleetId`, written as that fleet. */
async function motorcycleOf(fleetId: string, make: string): Promise<string> {
  const motorcycle = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.fleet_id', ${fleetId}, true)`;
    return tx.motorcycle.create({
      data: {
        fleetId,
        number: 101,
        make,
        acquiredOn: businessDayToDate(toBusinessDay("2026-01-01")),
        purchasePrice: 100_000,
        terms: {
          create: {
            fleet: { connect: { id: fleetId } },
            startsOn: businessDayToDate(toBusinessDay("2026-01-01")),
            dailyTarget: OPERATION.defaultDailyTarget,
            maintenanceShare: OPERATION.defaultMaintenanceShare,
          },
        },
      },
      select: { id: true },
    });
  });
  return motorcycle.id;
}

describe("two requests at once", () => {
  it("each read their own fleet's row by id, in the same tick", async () => {
    await asOwner(
      `INSERT INTO fleets (id, name, status)
       VALUES (${literal(OTHER_FLEET_ID)}, 'Other fleet', 'ACTIVE')
       ON CONFLICT (id) DO NOTHING`,
    );
    const mine = await motorcycleOf(LEGACY_FLEET_ID, "A");
    const theirs = await motorcycleOf(OTHER_FLEET_ID, "B");

    // Prisma gathered `findUnique` calls of one tick into one query, sent as
    // the first caller: the second fleet's read ran as the first fleet.
    const [first, second] = await Promise.all([
      runWithFleet(
        LEGACY_FLEET_ID,
        async () => await db.motorcycle.findUnique({ where: { id: mine }, select: { make: true } }),
      ),
      runWithFleet(
        OTHER_FLEET_ID,
        async () =>
          await db.motorcycle.findUnique({ where: { id: theirs }, select: { make: true } }),
      ),
    ]);
    expect(first?.make).toBe("A");
    expect(second?.make).toBe("B");
  });
});

describe("a pooled connection", () => {
  it("does not carry one request's fleet into the next request that names none", async () => {
    // One connection, borrowed twice in turn: a pool hands back the one it
    // was given last. The URL's default is the suite's seed fleet.
    const { prisma: client, close } = createPrismaClient(process.env.DATABASE_URL ?? "");
    try {
      // A Prisma query is sent when it is awaited: await inside each context.
      const [first] = await runWithFleet(
        OTHER_FLEET_ID,
        async () => await client.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`,
      );
      const [second] = await outsideAnyTenant(
        async () =>
          await client.$queryRaw<{ pid: number; fleet: string | null; actor: string | null }[]>`
            SELECT pg_backend_pid() AS pid,
                   current_setting('app.fleet_id', true) AS fleet,
                   current_setting('app.user_id', true) AS actor`,
      );
      expect(second?.pid).toBe(first?.pid);
      expect(second?.fleet).toBe(LEGACY_FLEET_ID);
      expect(second?.actor ?? "").toBe("");
    } finally {
      await close();
    }
  });
});

describe("fleet isolation", () => {
  it("does not show one fleet's motorcycle or revenue in another fleet context", async () => {
    await asOwner(
      `INSERT INTO fleets (id, name, status)
       VALUES (${literal(OTHER_FLEET_ID)}, 'Other fleet', 'ACTIVE')
       ON CONFLICT (id) DO NOTHING`,
    );

    const a = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.fleet_id', ${LEGACY_FLEET_ID}, true)`;
      const motorcycle = await tx.motorcycle.create({
        data: {
          fleetId: LEGACY_FLEET_ID,
          number: 101,
          make: "A",
          acquiredOn: businessDayToDate(toBusinessDay("2026-01-01")),
          purchasePrice: 100_000,
          terms: {
            create: {
              fleet: { connect: { id: LEGACY_FLEET_ID } },
              startsOn: businessDayToDate(toBusinessDay("2026-01-01")),
              dailyTarget: OPERATION.defaultDailyTarget,
              maintenanceShare: OPERATION.defaultMaintenanceShare,
            },
          },
        },
      });
      const revenue = await tx.revenue.create({
        data: {
          fleetId: LEGACY_FLEET_ID,
          date: businessDayToDate(REVENUE_DAY),
          motorcycleId: motorcycle.id,
          amount: OPERATION.defaultDailyTarget,
          type: "FULL_DAY",
          target: OPERATION.defaultDailyTarget,
          cashShare: OPERATION.defaultDailyTarget - OPERATION.defaultMaintenanceShare,
          maintenanceShare: OPERATION.defaultMaintenanceShare,
          clientMutationId: crypto.randomUUID(),
        },
      });
      await tx.ledgerEntry.createMany({
        data: draftRevenueEntries({
          id: revenue.id,
          date: REVENUE_DAY,
          cashShare: revenue.cashShare,
          maintenanceShare: revenue.maintenanceShare,
        }).map((draft) => lineFor(LEGACY_FLEET_ID, draft)),
      });
      return { motorcycle, revenue };
    });

    const b = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.fleet_id', ${OTHER_FLEET_ID}, true)`;
      const motorcycle = await tx.motorcycle.create({
        data: {
          fleetId: OTHER_FLEET_ID,
          number: 101,
          make: "B",
          acquiredOn: businessDayToDate(toBusinessDay("2026-01-01")),
          purchasePrice: 100_000,
          terms: {
            create: {
              fleet: { connect: { id: OTHER_FLEET_ID } },
              startsOn: businessDayToDate(toBusinessDay("2026-01-01")),
              dailyTarget: OPERATION.defaultDailyTarget,
              maintenanceShare: OPERATION.defaultMaintenanceShare,
            },
          },
        },
      });
      const revenue = await tx.revenue.create({
        data: {
          fleetId: OTHER_FLEET_ID,
          date: businessDayToDate(REVENUE_DAY),
          motorcycleId: motorcycle.id,
          amount: OPERATION.defaultDailyTarget,
          type: "FULL_DAY",
          target: OPERATION.defaultDailyTarget,
          cashShare: OPERATION.defaultDailyTarget - OPERATION.defaultMaintenanceShare,
          maintenanceShare: OPERATION.defaultMaintenanceShare,
          clientMutationId: crypto.randomUUID(),
        },
      });
      await tx.ledgerEntry.createMany({
        data: draftRevenueEntries({
          id: revenue.id,
          date: REVENUE_DAY,
          cashShare: revenue.cashShare,
          maintenanceShare: revenue.maintenanceShare,
        }).map((draft) => lineFor(OTHER_FLEET_ID, draft)),
      });
      return { motorcycle, revenue };
    });

    const visibleToA = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.fleet_id', ${LEGACY_FLEET_ID}, true)`;
      return {
        motorcycles: await tx.motorcycle.findMany({ select: { id: true } }),
        revenues: await tx.revenue.findMany({ select: { id: true } }),
      };
    });

    expect(visibleToA.motorcycles).toEqual([{ id: a.motorcycle.id }]);
    expect(visibleToA.revenues).toEqual([{ id: a.revenue.id }]);
    expect(visibleToA.motorcycles).not.toContainEqual({ id: b.motorcycle.id });
    expect(visibleToA.revenues).not.toContainEqual({ id: b.revenue.id });
  });

  it("hides another fleet's membership and name when only the active fleet is set", async () => {
    await asOwner(
      `INSERT INTO fleets (id, name, status)
       VALUES (${literal(OTHER_FLEET_ID)}, 'Other fleet', 'ACTIVE')
       ON CONFLICT (id) DO NOTHING`,
    );
    await asOwner(
      `INSERT INTO memberships (id, "fleetId", "userId", role, "isActive")
       SELECT gen_random_uuid(), ${literal(OTHER_FLEET_ID)}, u.id, 'MANAGER', true
         FROM users u
        WHERE u.username = 'lovelace'
        LIMIT 1`,
    );

    const visible = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.fleet_id', ${LEGACY_FLEET_ID}, true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', '', true)`;
      return {
        fleets: await tx.fleet.findMany({ select: { id: true, name: true } }),
        memberships: await tx.membership.findMany({
          select: { fleetId: true },
          where: { fleetId: { in: [LEGACY_FLEET_ID, OTHER_FLEET_ID] } },
        }),
      };
    });

    expect(visible.fleets.map((row) => row.id)).toEqual([LEGACY_FLEET_ID]);
    expect(visible.memberships.every((row) => row.fleetId === LEGACY_FLEET_ID)).toBe(true);
  });

  it("hides books when no fleet GUC is set", async () => {
    const visible = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.fleet_id', '', true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', '', true)`;
      return {
        motorcycles: await tx.motorcycle.findMany({ select: { id: true } }),
        revenues: await tx.revenue.findMany({ select: { id: true } }),
      };
    });
    expect(visible.motorcycles).toEqual([]);
    expect(visible.revenues).toEqual([]);
  });

  it("does not let one actor list another account's sessions", async () => {
    const manager = await createManager(`iso-mgr-${crypto.randomUUID()}@test.local`);
    const partner = await createUser({ role: "PARTNER" });
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${manager.id}, true)`;
      await tx.session.create({
        data: {
          tokenHash: `isolation-manager-${crypto.randomUUID()}`,
          userId: manager.id,
          fleetId: LEGACY_FLEET_ID,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    });
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${partner.id}, true)`;
      await tx.session.create({
        data: {
          tokenHash: `isolation-partner-${crypto.randomUUID()}`,
          userId: partner.id,
          fleetId: LEGACY_FLEET_ID,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    });

    const asPartner = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${partner.id}, true)`;
      await tx.$executeRaw`SELECT set_config('app.fleet_id', '', true)`;
      return tx.session.findMany({ select: { userId: true } });
    });
    expect(asPartner.every((row) => row.userId === partner.id)).toBe(true);
    expect(asPartner.some((row) => row.userId === manager.id)).toBe(false);
  });
});
