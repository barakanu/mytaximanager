/**
 * An invented nine-month fleet history for looking at the application.
 *
 * `pnpm db:seed` leaves the books empty; this script replays a fleet that grew
 * from one motorcycle to six, via `history.json` (the output of
 * `generate-history.ts`) and `plan.ts`, through the services. Idempotent on
 * empty books; refuses to touch a non-empty database.
 */
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import {
  type BusinessDay,
  CAPITAL_PARTNER_ROLES,
  FLEET_MANAGER_ROLES,
  OPERATION,
  dueWeekdays,
  loanCashFlow,
  toBusinessDay,
} from "@mtm/domain";
import { HISTORY, planReplay, plannedBalances } from "./plan";
config({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)) });

if (process.env.NODE_ENV === "production") {
  throw new Error("demo data is for development; refusing to run with NODE_ENV=production");
}

const { LEGACY_FLEET_ID, disconnectPrisma, enterFleet, prisma } = await import("@mtm/database");
enterFleet(LEGACY_FLEET_ID);
const services = await import("@mtm/services");
// Sync writers stay off the public barrel; the demo records through them the
// same way the device's queue does.
const { recordRevenue } = await import("../../src/documents/revenues");
const { recordExpense } = await import("../../src/documents/expenses");
const { createDebt } = await import("../../src/documents/debts");
const { recordRepayment } = await import("../../src/documents/repayments");
const { recordTransfer } = await import("../../src/ledger/movements");

const startedAt = performance.now();
const today = await services.currentBusinessDay();
// Whoever may record the fleet's work, and whoever may be named on its capital:
// the domain's two capabilities, so a seed whose only manager is a managing
// partner writes the books as well as one with a plain manager.
const manager = await prisma.user.findFirst({
  where: {
    memberships: {
      some: { role: { in: [...FLEET_MANAGER_ROLES] }, fleetId: LEGACY_FLEET_ID, isActive: true },
    },
    isActive: true,
  },
  include: { memberships: { where: { fleetId: LEGACY_FLEET_ID }, take: 1 } },
  orderBy: { createdAt: "asc" },
});
// A stable order: the history names a partner by index.
const partners = await prisma.user.findMany({
  where: {
    memberships: {
      some: { role: { in: [...CAPITAL_PARTNER_ROLES] }, fleetId: LEGACY_FLEET_ID, isActive: true },
    },
    isActive: true,
  },
  include: { memberships: { where: { fleetId: LEGACY_FLEET_ID }, take: 1 } },
  orderBy: { username: "asc" },
});
if (!manager || partners.length === 0) {
  throw new Error("No manager or no partner account. Run `pnpm db:seed` first.");
}
const managerActor = {
  ...manager,
  fleetId: LEGACY_FLEET_ID,
  role: manager.memberships[0]?.role ?? "MANAGER",
};
const partnerActors = partners.map((partner) => ({
  ...partner,
  fleetId: LEGACY_FLEET_ID,
  role: partner.memberships[0]?.role ?? "PARTNER",
}));

// The week the books are kept to is the one stored, as every screen reads it:
// on empty books, the first week provisioning wrote from `OPERATION`.
const week = await services.weekInForce(today);
const terms = {
  workingDays: dueWeekdays(week.kinds),
  dailyTarget: OPERATION.defaultDailyTarget,
  maintenanceShare: OPERATION.defaultMaintenanceShare,
};
const plan = planReplay(HISTORY, today, terms);
const planned = plannedBalances(plan, terms);
if (planned.firstOverdraft) {
  throw new Error(`The plan overdraws an account: ${JSON.stringify(planned.firstOverdraft)}`);
}

// ---- Empty books, or nothing ----------------------------------------------
// All of it or none of it. Filling only the tables that happen to be empty
// would lay half a history over somebody else's rows and call the result the
// demo: the figures would add up to nothing anyone planned, and say so nowhere.
const held = {
  motorcycles: await prisma.motorcycle.count(),
  drivers: await prisma.driver.count(),
  revenues: await prisma.revenue.count(),
  expenses: await prisma.expense.count(),
  contributions: await prisma.contribution.count(),
  debts: await prisma.debt.count(),
  ledgerEntries: await prisma.ledgerEntry.count(),
};
if (Object.values(held).some((rows) => rows > 0)) {
  console.info("these books are not empty: nothing written", held);
  console.info("for the demo books, start from empty ones: `pnpm db:reset`, then `pnpm db:seed`");
  await disconnectPrisma();
  process.exit(0);
}

/**
 * One write. A refusal ends the replay and names the record: the tables begun
 * so far would be skipped by a second run, so the books are started again from
 * an empty database rather than patched.
 */
async function write<Result>(record: object, run: () => Promise<Result>): Promise<Result> {
  try {
    return await run();
  } catch (error) {
    throw new Error(
      `The services refused ${JSON.stringify(record)}. The demo books are partly written: ` +
        "start again from empty books (`pnpm db:reset`, then `pnpm db:seed`).",
      { cause: error },
    );
  }
}

/** Every day the plan names, whatever record it belongs to. */
function plannedDays(value: unknown): BusinessDay[] {
  return [...JSON.stringify(value).matchAll(/"(\d{4}-\d{2}-\d{2})"/g)].map((match) =>
    toBusinessDay(match[1]!),
  );
}

/**
 * The row a plan record points at: a motorcycle by its number, a driver by
 * name. Books that are not the demo's own have none.
 */
function idIn<Key>(ids: ReadonlyMap<Key, string>, key: Key): string {
  const id = ids.get(key);
  if (!id) throw new Error(`Nothing here is called ${String(key)}: these are not the demo's books`);
  return id;
}

// ---- The activity's first day -----------------------------------------------
// Empty books start on the day their terms were written, and the history is
// months older: the first day moves back to its earliest day first, from the
// front door Settings uses, or every entry before today would be refused.
const days = plannedDays(plan);
if (days.length === 0) {
  throw new Error("The demo plan names no days");
}
const firstDay = days.reduce((earliest, day) => (day < earliest ? day : earliest), days[0]!);
await write({ activityStartsOn: firstDay }, () =>
  services.updateActivityStart(
    { activityStartsOn: firstDay, reason: "Demonstration books: the history starts here" },
    managerActor,
  ),
);

// ---- Fleet ---------------------------------------------------------------
for (const motorcycle of plan.motorcycles) {
  await write(motorcycle, () =>
    services.upsertMotorcycle(
      {
        ...motorcycle,
        dailyTarget: terms.dailyTarget,
        maintenanceShare: terms.maintenanceShare,
        notes: null,
      },
      managerActor,
      today,
    ),
  );
}
const motorcycleIds = new Map(
  (await prisma.motorcycle.findMany()).map((row) => [row.number, row.id]),
);

for (const driver of plan.drivers) {
  await write(driver, () => services.upsertDriver(driver, managerActor, today));
}
const driverIds = new Map((await prisma.driver.findMany()).map((row) => [row.name, row.id]));

// Before the takings: a day's takings name whoever rode that day, and a
// motorcycle off the road is asked for none.
for (const standDown of plan.standDowns) {
  await write(standDown, () =>
    services.declareStandDown(
      {
        motorcycleId: idIn(motorcycleIds, standDown.motorcycle),
        startsOn: standDown.from,
        reason: standDown.reason,
      },
      managerActor,
      today,
    ),
  );
}
for (const suspension of plan.suspensions) {
  await write(suspension, () =>
    services.declareSuspension(
      { driverId: idIn(driverIds, suspension.driver), startsOn: suspension.from },
      managerActor,
      today,
    ),
  );
}
for (const assignment of plan.assignments) {
  await write(assignment, () =>
    services.replaceDriver(
      {
        motorcycleId: idIn(motorcycleIds, assignment.motorcycle),
        driverId: idIn(driverIds, assignment.driver),
        startsOn: assignment.startsOn,
        reason: "demo seed",
      },
      managerActor,
      today,
    ),
  );
}

// ---- Revenues ------------------------------------------------------------
for (const taking of plan.takings) {
  await write(taking, () =>
    recordRevenue(
      {
        clientMutationId: crypto.randomUUID(),
        motorcycleId: idIn(motorcycleIds, taking.motorcycle),
        date: taking.day,
        amount: taking.amount,
        type: taking.type,
        reason: taking.reason,
        note: null,
      },
      managerActor,
    ),
  );
}

// ---- Expenses ------------------------------------------------------------
for (const expense of plan.expenses) {
  await write(expense, () =>
    recordExpense(
      {
        clientMutationId: crypto.randomUUID(),
        date: expense.day,
        category: expense.category,
        amount: expense.amount,
        account: expense.account,
        motorcycleId: expense.motorcycle === null ? null : idIn(motorcycleIds, expense.motorcycle),
        description: expense.description,
        supplier: null,
      },
      managerActor,
    ),
  );
}

// ---- Capital -------------------------------------------------------------
for (const contribution of plan.contributions) {
  const partner = partnerActors[contribution.partner % partnerActors.length]!;
  await write(contribution, () =>
    services.recordContribution(
      {
        clientMutationId: crypto.randomUUID(),
        date: contribution.day,
        partnerId: partner.id,
        amount: contribution.amount,
        foreignAmount: null,
        foreignFees: null,
        reference: null,
        purpose: contribution.purpose,
      },
      partner,
    ),
  );
}

// ---- Debts ---------------------------------------------------------------
for (const debt of plan.debts) {
  const { debt: opened } = await write(debt, () =>
    createDebt(
      {
        clientMutationId: crypto.randomUUID(),
        type: debt.type,
        counterparty: debt.counterparty,
        driverId: debt.driver === null ? null : idIn(driverIds, debt.driver),
        initialAmount: debt.initialAmount,
        contractedOn: debt.contractedOn,
        dueOn: debt.dueOn,
        description: null,
        ...(loanCashFlow(debt.type) ? { account: "CASH" as const } : {}),
      },
      managerActor,
    ),
  );
  for (const repayment of debt.repayments) {
    await write({ debt: debt.counterparty ?? debt.driver, ...repayment }, () =>
      recordRepayment(
        {
          clientMutationId: crypto.randomUUID(),
          debtId: opened.id,
          date: repayment.day,
          amount: repayment.amount,
          account: "CASH",
          note: null,
        },
        managerActor,
      ),
    );
  }
}

// ---- Cash movements ------------------------------------------------------
for (const transfer of plan.transfers) {
  await write(transfer, () =>
    recordTransfer(
      {
        clientMutationId: crypto.randomUUID(),
        date: transfer.day,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        amount: transfer.amount,
        label: transfer.label,
      },
      managerActor,
    ),
  );
}
for (const adjustment of plan.adjustments) {
  await write(adjustment, () =>
    services.recordAdjustment(
      {
        clientMutationId: crypto.randomUUID(),
        date: adjustment.day,
        account: "CASH",
        direction: "OUT",
        amount: adjustment.amount,
        reason: adjustment.reason,
      },
      managerActor,
    ),
  );
}

// ---- What the books now hold ----------------------------------------------
const balances = await services.accountBalances();
// The overdraft check above is worth what the plan's sums are worth: the
// ledger ends where the plan said it would, or this is not the demo.
if (
  balances.cash !== planned.closing.cash ||
  balances.maintenanceFund !== planned.closing.maintenanceFund
) {
  throw new Error(
    `The ledger holds ${JSON.stringify(balances)}, the plan ${JSON.stringify(planned.closing)}`,
  );
}
const revenuesByType = await prisma.revenue.groupBy({ by: ["type"], _count: true });
console.info("demo data ready", {
  today,
  replayed: { from: plan.calendar.dayAt(0), to: plan.calendar.end },
  takings: {
    fromHistory: plan.takings.filter((taking) => taking.fromHistory).length,
    gapsFilled: plan.takings.filter((taking) => !taking.fromHistory).length,
    leftUnrecorded: plan.leftUnrecorded,
    droppedBeforeService: plan.dropped.filter((one) => one.why === "BEFORE_SERVICE").length,
    droppedOnNonWorkingDay: plan.dropped.filter((one) => one.why === "NON_WORKING_DAY").length,
    droppedStoodDown: plan.dropped.filter((one) => one.why === "STOOD_DOWN").length,
  },
  rows: {
    motorcycles: await prisma.motorcycle.count(),
    drivers: await prisma.driver.count(),
    revenues: Object.fromEntries(revenuesByType.map((row) => [row.type, row._count])),
    expenses: await prisma.expense.count(),
    contributions: await prisma.contribution.count(),
    debts: await prisma.debt.count(),
    ledgerEntries: await prisma.ledgerEntry.count(),
  },
  balances,
  seconds: Math.round((performance.now() - startedAt) / 100) / 10,
});
await disconnectPrisma();
