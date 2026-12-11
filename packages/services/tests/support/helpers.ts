import { LEGACY_FLEET_ID, Prisma, prisma } from "@mtm/database";
import {
  executeAsOwner,
  truncateOperationalTables,
  upsertOperatingTerms,
} from "@mtm/database/owner";
import {
  type Account,
  type BusinessDay,
  type DraftLedgerEntry,
  OPERATION,
  type Role,
  type ShortfallReason,
  businessDayToDate,
  draftContributionEntry,
  draftExpenseEntry,
  draftPayoutEntry,
  draftRepaymentEntry,
  draftRevenueEntries,
  draftSaleEntry,
  toBusinessDay,
} from "@mtm/domain";
import { invalidInput } from "@mtm/domain/errors";
import { DEFAULT_LOCALE } from "@mtm/platform/i18n";
import { hashSecret } from "@mtm/platform/security";
import type { AuditEntityType } from "../../src/audit/columns";
import { listEntityHistory } from "../../src/audit/history";
import { recordRevenue } from "../../src/documents/revenues";
import { endAssignment, replaceDriver } from "../../src/fleet/assignments";
import type { Actor } from "../../src/shared/actor";
import { resetPlatformProfileCache } from "../../src/platform/profile";
import { resetFleetSettingsCache } from "../../src/shared/fleet-settings";
import { assertNotInTheFuture, resetOperatingTermsCache } from "../../src/shared/terms";
import { TEST_ACTIVITY_START, seedWeekStatement } from "./seed-week";

/**
 * Support for tests that run against a real PostgreSQL instance.
 *
 * These exist because the most important guarantees in this application are not
 * in TypeScript: the partial unique index, the CHECK constraints and the
 * append-only trigger. A unit test cannot reach them, and they are precisely
 * what keeps a bad write from silently corrupting the figures.
 *
 * Uses the same `prisma` singleton the services under test use. A second
 * PrismaClient against the same URL opens a second pool; truncates and writes
 * then race across connections in ways that look like missing rows.
 */

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required to run integration tests");
}

export const db = prisma;

/**
 * A well-formed digest no secret can match — for fixtures that never sign in.
 * Same shape as `decoyDigest()` at the compiled factor: a PHC string with a
 * zeroed 16-byte salt and 64-byte hash, in unpadded base64.
 */
export const FAKE_PASSWORD_HASH = `$scrypt$ln=16,r=8,p=1$${"A".repeat(22)}$${"A".repeat(86)}`;

/**
 * What a generated temporary password looks like: three groups of four from an
 * alphabet with nothing that reads as another character.
 */
export const TEMPORARY_PASSWORD_SHAPE = /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/;

/** The owner's connection string, which fixtures need and the services must not have. */
export function ownerConnectionString(): string {
  return process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL!;
}

/**
 * Runs one statement as the schema owner.
 *
 * For guarantees that only bite an owner. The application role holds no
 * TRUNCATE, no UPDATE or DELETE on an append-only table, and owns nothing, so
 * a test of the triggers behind those issued on its connection would prove the
 * missing grant and never reach the trigger.
 */
export async function asOwner(statement: string): Promise<void> {
  await executeAsOwner(ownerConnectionString(), statement);
}

/** A SQL literal for a statement run through `asOwner`. */
export function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Empties every table between tests.
 *
 * TRUNCATE rather than DELETE: the ledger's append-only trigger fires on DELETE
 * and would — correctly — refuse. Truncate of append-only tables needs the
 * fixture GUC, applied on a dedicated connection so it cannot be lost mid-pool,
 * and the owner's connection, because the application role has no TRUNCATE.
 */
export async function resetDatabase(): Promise<void> {
  await truncateOperationalTables({
    connectionString: ownerConnectionString(),
    includeUsers: true,
  });
  await ensureFleet();
  // The fleet row is kept by the truncate, and a manager may rename it: the
  // next file reads the name and the contact the seed gives it.
  await asOwner(
    `UPDATE fleets SET name = 'Fleet', "contactPhone" = NULL WHERE id = ${literal(LEGACY_FLEET_ID)}`,
  );
  await resetFleetSettings();
  // Every account owes a second factor; keep the column aligned with that rule
  // when a file flipped it during an older scenario.
  await asOwner(`UPDATE platform_settings SET "requireMfa" = true WHERE id = 'current'`);
  await setPlatformProfile({});
  // The operations row and the week are kept by the truncate. A file that
  // moved the first day or wrote a week of its own, or the end-to-end suite
  // that seeds every day due into a database of its own, would otherwise leave
  // them for the next file. The seed terms and week are the fixture every
  // other test is written for.
  await restoreSeededTerms();
  await restoreSeedWeek();
}

/** The platform's coordinates a database starts with, and these on top. */
export async function setPlatformProfile(values: Partial<Record<string, string>>): Promise<void> {
  const columns = Object.values(Prisma.PlatformSettingsScalarFieldEnum).filter(
    (column) => !["id", "requireMfa", "createdAt", "updatedAt"].includes(column),
  );
  await asOwner(
    `UPDATE platform_settings SET ${columns
      .map((column) => `"${column}" = ${values[column] ? literal(values[column]) : "DEFAULT"}`)
      .join(", ")} WHERE id = 'current'`,
  );
  resetPlatformProfileCache();
}

async function ensureFleet(): Promise<void> {
  await upsertOperatingTerms(ownerConnectionString(), OPERATION);
}

/**
 * The settings row as a new database starts it — its columns' defaults, which
 * are `DEFAULT_FLEET_SETTINGS` (`fleet-settings.test.ts` holds the two
 * together). The row describes the deployment, so it is kept by the reset;
 * a test that tuned it must not leave its figures to the next file.
 */
async function resetFleetSettings(): Promise<void> {
  const columns = Object.values(Prisma.FleetSettingsScalarFieldEnum).filter(
    (column) => !["fleetId", "createdAt", "updatedAt"].includes(column),
  );
  await asOwner(
    `UPDATE fleet_settings SET ${columns.map((column) => `"${column}" = DEFAULT`).join(", ")}`,
  );
  resetFleetSettingsCache();
}

/**
 * The operations row back as the seed wrote it, for a file that changed the
 * zone, the currency, the peg, the defaults or the activity's start: the row
 * is kept by the reset, and the migrate step no longer rewrites it.
 *
 * Past the two triggers that fix the zone and the currency once money exists,
 * which a test may have left behind: switched off inside the one transaction
 * that puts the row back, so no other connection ever sees them off.
 */
export async function restoreSeededTerms(): Promise<void> {
  const peg = OPERATION.fixedRate;
  const fixed = [
    "operations_currency_fixed_once_money_exists",
    "operations_time_zone_fixed_once_money_exists",
  ];
  const triggers = (verb: "ENABLE" | "DISABLE") =>
    `ALTER TABLE operations ${fixed.map((name) => `${verb} TRIGGER ${name}`).join(", ")};`;
  await asOwner(
    `BEGIN;
     ${triggers("DISABLE")}
     UPDATE operations SET
       "timeZone" = ${literal(OPERATION.timeZone)},
       "currencyCode" = ${literal(OPERATION.currency.code)},
       "minorUnitExponent" = ${OPERATION.currency.minorUnitExponent},
       "defaultDailyTarget" = ${OPERATION.defaultDailyTarget},
       "defaultMaintenanceShare" = ${OPERATION.defaultMaintenanceShare},
       "foreignCurrencyCode" = ${peg ? literal(peg.foreignCode) : "NULL"},
       "foreignMinorUnitExponent" = ${peg ? peg.foreignMinorUnitExponent : "NULL"},
       "pegScaled" = ${peg ? peg.scaledRate : "NULL"},
       "activityStartsOn" = DATE ${literal(TEST_ACTIVITY_START)}
       WHERE "fleetId" = ${literal(LEGACY_FLEET_ID)};
     ${triggers("ENABLE")}
     COMMIT;`,
  );
  resetOperatingTermsCache();
}

/** What an account under test may differ in; everything else is a placeholder. */
export interface UserFixture {
  readonly role: Role;
  /** A handle; one is made up when neither a handle nor an address is given. */
  readonly username?: string | null;
  readonly email?: string | null;
  readonly name?: string;
  /** Hashed for real when given, so the account can sign in; a decoy digest otherwise. */
  readonly password?: string;
  readonly locale?: string;
  readonly isActive?: boolean;
}

let fixtureAccounts = 0;

/**
 * The one way this suite opens an account behind the services' back.
 *
 * The row it returns carries `id` and `role`, so it is also the `Actor` a
 * service is called as. Only an account that signs in pays for a real digest.
 */
export async function createUser(fixture: UserFixture) {
  await ensureFleet();
  fixtureAccounts += 1;
  const email = fixture.email ?? null;
  const username = fixture.username ?? (email ? null : `user-${fixtureAccounts}`);
  return db.user
    .create({
      data: {
        username,
        email,
        name: fixture.name ?? `Test ${fixture.role.toLowerCase().replace("_", " ")}`,
        passwordHash: fixture.password ? await hashSecret(fixture.password) : FAKE_PASSWORD_HASH,
        locale: fixture.locale ?? DEFAULT_LOCALE,
        isActive: fixture.isActive ?? true,
        memberships: {
          create: {
            fleetId: LEGACY_FLEET_ID,
            role: fixture.role,
            isActive: fixture.isActive ?? true,
          },
        },
      },
    })
    .then((user) => ({ ...user, fleetId: LEGACY_FLEET_ID, role: fixture.role }));
}

export async function createManager(email = "manager@test.local") {
  return createUser({ role: "MANAGER", email, name: "Test manager" });
}

/** Buyer address on paid invoices; required before a manager may declare a payment. */
export async function giveBillingAddress(
  fleetId: string,
  address = "12 Test Road\nTest City",
): Promise<void> {
  await asOwner(
    `UPDATE fleets SET "billingAddress" = ${literal(address)} WHERE id = ${literal(fleetId)}`,
  );
}

export async function createManagingPartner(email = "managing-partner@test.local") {
  return createUser({ role: "MANAGER_PARTNER", email, name: "Test managing partner" });
}

export async function createPartner(email = "partner@test.local") {
  return createUser({ role: "PARTNER", email, name: "Test partner" });
}

/**
 * An account that runs the platform: named in `platform_operators` the way
 * `pnpm operator:grant` names one, as the schema owner. It sits in the legacy
 * fleet as a partner, like any account must sit somewhere to sign in.
 */
export async function createPlatformOperator(email = "operator@test.local") {
  const user = await createUser({ role: "PARTNER", email, name: "Test operator" });
  await asOwner(`INSERT INTO platform_operators ("userId") VALUES (${literal(user.id)})`);
  return user;
}

/**
 * A motorcycle's first terms, for a row written without the service: its
 * daily target and share are dated terms of their own, and a motorcycle is
 * never without them. From a day before any test's, since the first terms
 * speak for every day before them anyway.
 */
export function firstTerms(
  dailyTarget: number = OPERATION.defaultDailyTarget,
  maintenanceShare: number = OPERATION.defaultMaintenanceShare,
) {
  return {
    create: {
      fleet: { connect: { id: LEGACY_FLEET_ID } },
      startsOn: businessDayToDate(toBusinessDay("2000-01-01")),
      dailyTarget,
      maintenanceShare,
    },
  };
}

/**
 * A motorcycle bought on `acquiredOn` (1 January 2026 unless said) and in
 * service from `enteredServiceOn` (5 January 2026 unless said), at the
 * operation's default terms. Nobody rides it: a day it is asked for is a day
 * with no driver unless the test gives it a rider (`createRider`).
 */
export async function createMotorcycle(
  overrides: Partial<{
    number: number;
    acquiredOn: string;
    enteredServiceOn: string | null;
    dailyTarget: number;
    maintenanceShare: number;
    purchasePrice: number;
  }> = {},
) {
  const number = overrides.number ?? 1;
  return db.motorcycle.create({
    data: {
      fleetId: LEGACY_FLEET_ID,
      number,
      make: "Test",
      acquiredOn: businessDayToDate(toBusinessDay(overrides.acquiredOn ?? "2026-01-01")),
      enteredServiceOn: businessDayToDate(
        toBusinessDay(overrides.enteredServiceOn ?? "2026-01-05"),
      ),
      purchasePrice: overrides.purchasePrice ?? 500_000,
      terms: firstTerms(overrides.dailyTarget, overrides.maintenanceShare),
    },
  });
}

/**
 * A driver who rides `motorcycleId` from `startsOn` (1 January 2026 unless
 * said) and still does: what makes a day of it due rather than one with no
 * driver.
 */
export async function createRider(
  motorcycleId: string,
  name = "Test rider",
  startsOn = "2026-01-01",
) {
  const driver = await db.driver.create({
    data: {
      fleetId: LEGACY_FLEET_ID,
      name,
      joinedOn: businessDayToDate(toBusinessDay("2026-01-01")),
    },
  });
  await db.assignment.create({
    data: {
      fleetId: LEGACY_FLEET_ID,
      motorcycleId,
      driverId: driver.id,
      startsOn: businessDayToDate(toBusinessDay(startsOn)),
    },
  });
  return driver;
}

/**
 * Puts a driver on a motorcycle the way the product does: `replaceDriver`,
 * then `endAssignment` when the ride already has a last day. Fixtures that
 * used to call `assignDriver` go through here so tests cannot invent a second
 * write path.
 */
export async function putRide(
  input: {
    readonly motorcycleId: string;
    readonly driverId: string;
    readonly startsOn: BusinessDay;
    readonly endsOn?: BusinessDay | null | undefined;
    readonly notes?: string | null;
  },
  actor: Actor,
  today: BusinessDay,
): Promise<void> {
  // Judge the last day before writing: `replaceDriver` and `endAssignment`
  // each commit on their own, and a fixture must not leave a half-ride when
  // the end would be refused.
  if (input.endsOn != null) {
    assertNotInTheFuture(input.endsOn, today, "endsOn");
    if (input.endsOn < input.startsOn) {
      throw invalidInput("validation.endBeforeStart", "An assignment cannot end before it starts");
    }
  }
  await replaceDriver(
    {
      motorcycleId: input.motorcycleId,
      driverId: input.driverId,
      startsOn: input.startsOn,
      notes: input.notes,
      reason: "test fixture",
    },
    actor,
    today,
  );
  if (input.endsOn == null) return;
  const ride = await db.assignment.findFirstOrThrow({
    where: {
      motorcycleId: input.motorcycleId,
      driverId: input.driverId,
      startsOn: businessDayToDate(input.startsOn),
    },
    select: { id: true },
  });
  await endAssignment({ id: ride.id, endsOn: input.endsOn, reason: "test fixture" }, actor, today);
}

/**
 * Puts back the one week a test database is seeded with, for a suite that set
 * weeks of its own (`seedWeekStatement`).
 */
export async function restoreSeedWeek(): Promise<void> {
  await asOwner(seedWeekStatement());
}

export async function createDriver(name = "Test driver") {
  return db.driver.create({
    data: {
      fleetId: LEGACY_FLEET_ID,
      name,
      joinedOn: businessDayToDate(toBusinessDay("2026-01-01")),
    },
  });
}

/**
 * Who reads a trail in a test that is about what the trail says rather than
 * who may read it: a manager, whom no trail refuses. Checked by role alone, so
 * no account needs to exist.
 */
const TRAIL_READER: Actor = {
  id: "00000000-0000-4000-8000-000000000000",
  fleetId: LEGACY_FLEET_ID,
  role: "MANAGER",
};

/** Every change of one fiche, oldest first, as a manager reads it. */
export function trailOf(entityType: AuditEntityType, lineageOrEntityId: string) {
  return listEntityHistory(entityType, lineageOrEntityId, TRAIL_READER, 1_000);
}

/** A fresh identifier for each operation, as the client would mint one. */
export function mutationId(): string {
  return crypto.randomUUID();
}

/**
 * A day's takings, recorded through the service: a full day at the default
 * target, or a shorter one explained by `reason`. The service settles the type
 * from the amount, so only the reason is the caller's to choose.
 */
export async function takings(
  actor: Actor,
  motorcycleId: string,
  date: string,
  amount: number = OPERATION.defaultDailyTarget,
  reason: ShortfallReason = "INCIDENT",
) {
  const full = amount >= OPERATION.defaultDailyTarget;
  const { revenue } = await recordRevenue(
    {
      clientMutationId: mutationId(),
      motorcycleId,
      date: toBusinessDay(date),
      amount,
      type: full ? "FULL_DAY" : "PARTIAL",
      reason: full ? null : reason,
    },
    actor,
  );
  return revenue;
}

// ------------------------------------------------------- Records written by hand

/**
 * A drafted line, as the table stores it.
 *
 * Tests that go around the services still write what a service would: the
 * database refuses a record without its lines, a line that disagrees with its
 * record, and a line about another day.
 */
export function storedLine(
  draft: DraftLedgerEntry,
  createdById: string | null = null,
): Prisma.LedgerEntryCreateManyInput {
  return {
    fleetId: LEGACY_FLEET_ID,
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
    createdById,
  };
}

/** Full-day takings and their lines, written in one transaction without the service. */
export async function writtenRevenue(input: {
  motorcycleId: string;
  date?: string;
  cashShare?: number;
  maintenanceShare?: number;
  createdById?: string | null;
}) {
  const date = toBusinessDay(input.date ?? "2026-09-07");
  const maintenanceShare = input.maintenanceShare ?? OPERATION.defaultMaintenanceShare;
  const cashShare = input.cashShare ?? OPERATION.defaultDailyTarget - maintenanceShare;
  return db.$transaction(async (client) => {
    const revenue = await client.revenue.create({
      data: {
        fleetId: LEGACY_FLEET_ID,
        date: businessDayToDate(date),
        motorcycleId: input.motorcycleId,
        amount: cashShare + maintenanceShare,
        type: "FULL_DAY",
        target: cashShare + maintenanceShare,
        cashShare,
        maintenanceShare,
        clientMutationId: mutationId(),
        createdById: input.createdById ?? null,
      },
    });
    const drafts = draftRevenueEntries({ id: revenue.id, date, cashShare, maintenanceShare });
    await client.ledgerEntry.createMany({
      data: drafts.map((draft) => storedLine(draft, input.createdById)),
    });
    return revenue;
  });
}

/** An expense and its line, written in one transaction without the service. */
export async function writtenExpense(
  input: {
    date?: string;
    amount?: number;
    account?: Account;
    createdById?: string | null;
  } = {},
) {
  const date = toBusinessDay(input.date ?? "2026-09-07");
  const amount = input.amount ?? 1_000;
  const account = input.account ?? "CASH";
  return db.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: {
        fleetId: LEGACY_FLEET_ID,
        date: businessDayToDate(date),
        category: "FUEL",
        amount,
        account,
        description: "Fuel",
        clientMutationId: mutationId(),
        createdById: input.createdById ?? null,
      },
    });
    await tx.ledgerEntry.create({
      data: storedLine(
        draftExpenseEntry({ id: expense.id, date, amount, account }),
        input.createdById,
      ),
    });
    return expense;
  });
}

/** A contribution, its foreign debit if any, and its line, in one transaction. */
export async function writtenContribution(input: {
  partnerId: string;
  date?: string;
  amount?: number;
  transfer?: { currencyCode: string; amount: number; fees: number; minorUnitExponent: number };
}) {
  const date = toBusinessDay(input.date ?? "2026-09-07");
  const amount = input.amount ?? 100_000;
  return db.$transaction(async (tx) => {
    const contribution = await tx.contribution.create({
      data: {
        fleetId: LEGACY_FLEET_ID,
        date: businessDayToDate(date),
        partnerId: input.partnerId,
        amount,
        clientMutationId: mutationId(),
        ...(input.transfer ? { transfer: { create: input.transfer } } : {}),
      },
      include: { transfer: true },
    });
    await tx.ledgerEntry.create({
      data: storedLine(draftContributionEntry({ id: contribution.id, date, amount })),
    });
    return contribution;
  });
}

/** A supplier balance, which moves no cash when it is opened. */
export async function writtenDebt(
  input: {
    date?: string;
    amount?: number;
    dueOn?: string | null;
    createdById?: string | null;
  } = {},
) {
  return db.debt.create({
    data: {
      fleetId: LEGACY_FLEET_ID,
      type: "SUPPLIER",
      counterparty: "Garage",
      initialAmount: input.amount ?? 100_000,
      contractedOn: businessDayToDate(toBusinessDay(input.date ?? "2026-09-07")),
      dueOn: input.dueOn ? businessDayToDate(toBusinessDay(input.dueOn)) : null,
      clientMutationId: mutationId(),
      createdById: input.createdById ?? null,
    },
  });
}

/** A repayment on a supplier balance, and its line, in one transaction. */
export async function writtenRepayment(
  input: { debtId?: string; date?: string; amount?: number; createdById?: string | null } = {},
) {
  const date = toBusinessDay(input.date ?? "2026-09-07");
  const amount = input.amount ?? 10_000;
  const debtId = input.debtId ?? (await writtenDebt()).id;
  return db.$transaction(async (tx) => {
    const repayment = await tx.repayment.create({
      data: {
        fleetId: LEGACY_FLEET_ID,
        debtId,
        date: businessDayToDate(date),
        amount,
        account: "CASH",
        clientMutationId: mutationId(),
        createdById: input.createdById ?? null,
      },
    });
    await tx.ledgerEntry.create({
      data: storedLine(
        draftRepaymentEntry({ id: repayment.id, date, amount, account: "CASH", cashFlow: "out" }),
        input.createdById,
      ),
    });
    return repayment;
  });
}

/**
 * A motorcycle sold and the sale that says for how much.
 *
 * The motorcycle is marked sold first: the database refuses a sale of one
 * that is still in the fleet.
 */
export async function writtenSale(
  input: {
    motorcycleId?: string;
    date?: string;
    amount?: number;
    createdById?: string | null;
  } = {},
) {
  const date = toBusinessDay(input.date ?? "2026-09-07");
  const amount = input.amount ?? 200_000;
  const motorcycleId = input.motorcycleId ?? (await createMotorcycle()).id;
  await db.motorcycle.update({
    where: { id: motorcycleId },
    data: { status: "SOLD", leftServiceOn: businessDayToDate(date) },
  });
  return db.$transaction(async (tx) => {
    const sale = await tx.motorcycleSale.create({
      data: {
        fleetId: LEGACY_FLEET_ID,
        motorcycleId,
        date: businessDayToDate(date),
        amount,
        account: "CASH",
        clientMutationId: mutationId(),
        createdById: input.createdById ?? null,
      },
    });
    await tx.ledgerEntry.create({
      data: storedLine(
        draftSaleEntry({ id: sale.id, date, amount, account: "CASH" }),
        input.createdById,
      ),
    });
    return sale;
  });
}

/** Money paid out to a partner, and its line, in one transaction. */
export async function writtenPayout(input: {
  partnerId: string;
  date?: string;
  amount?: number;
  createdById?: string | null;
}) {
  const date = toBusinessDay(input.date ?? "2026-09-07");
  const amount = input.amount ?? 50_000;
  return db.$transaction(async (tx) => {
    const payout = await tx.payout.create({
      data: {
        fleetId: LEGACY_FLEET_ID,
        partnerId: input.partnerId,
        date: businessDayToDate(date),
        amount,
        account: "CASH",
        clientMutationId: mutationId(),
        createdById: input.createdById ?? null,
      },
    });
    await tx.ledgerEntry.create({
      data: storedLine(
        draftPayoutEntry({ id: payout.id, date, amount, account: "CASH" }),
        input.createdById,
      ),
    });
    return payout;
  });
}
