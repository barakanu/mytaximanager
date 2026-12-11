import { prisma } from "@mtm/database";
import { dateToBusinessDay, isInService } from "@mtm/domain";
import { driverPaperAlerts } from "../fleet/driver-papers";
import { fleetPaperAlerts } from "../fleet/papers";
import { currentBusinessDay } from "../shared/terms";

/**
 * What a new fleet still needs before its books run on their own: the terms
 * its days are measured against, a motorcycle in service, and a driver — the
 * essentials, counted apart. The papers every motorcycle and driver carries,
 * the books' first day, opening debts and advances, a capital contribution
 * for cash already in the drawer, someone invited (manager by default),
 * evening reminders, the unlock code and the billing address are offered
 * beside those, never required: a fleet run by its owner alone, with no prior
 * balances, is a whole fleet the evening it records its first takings.
 *
 * Derived from the books — no checklist table.
 */
export type FleetSetupProgress = {
  readonly operation: boolean;
  readonly motorcycle: boolean;
  readonly driver: boolean;
  /**
   * Every motorcycle on the road and every driver has a known term for each
   * paper they must carry — what the day's paper alerts ask for.
   */
  readonly papers: boolean;
  /**
   * The activity's first day was moved earlier than the day the fleet opened,
   * so past days and opening balances can be recorded.
   */
  readonly booksStart: boolean;
  /** The buyer address printed on subscription invoices. */
  readonly billingAddress: boolean;
  readonly opening: boolean;
  /** A capital contribution: cash already in the drawer when the books start. */
  readonly capital: boolean;
  readonly team: boolean;
  readonly pin: boolean;
  /** Evening reminders enabled on at least one of this account's devices. */
  readonly notifications: boolean;
  /** Every required step done: terms, a motorcycle in service, and a driver. */
  readonly complete: boolean;
  /** Of the essentials, how many are done, and how many there are. */
  readonly done: number;
  readonly total: number;
  /** Of the steps beyond them, how many are done, and how many there are. */
  readonly extrasDone: number;
  readonly extrasTotal: number;
};

/** The next fact the books still require, in the order a first evening needs them. */
export type RequiredSetupStep = "operation" | "motorcycle" | "driver";

/** Null once terms, a motorcycle in service and a driver are all recorded. */
export function nextRequiredSetupStep(progress: FleetSetupProgress): RequiredSetupStep | null {
  if (!progress.operation) return "operation";
  if (!progress.motorcycle) return "motorcycle";
  if (!progress.driver) return "driver";
  return null;
}

/** Progress derived from the books; seeded operating terms already count. */
export async function fleetSetupProgress(
  fleetId: string,
  userId: string,
): Promise<FleetSetupProgress> {
  const today = await currentBusinessDay();
  const [
    fleet,
    motorcycles,
    drivers,
    operation,
    debts,
    contributions,
    members,
    invitations,
    user,
    pushDevices,
    motorcyclePapers,
    driverPapers,
  ] = await Promise.all([
    prisma.fleet.findUniqueOrThrow({
      where: { id: fleetId },
      select: { createdAt: true, billingAddress: true },
    }),
    prisma.motorcycle.findMany({
      where: { fleetId },
      select: { enteredServiceOn: true, leftServiceOn: true },
    }),
    prisma.driver.count({ where: { fleetId, anonymizedAt: null } }),
    prisma.operation.findUnique({
      where: { fleetId },
      select: { createdAt: true, updatedAt: true, activityStartsOn: true },
    }),
    prisma.debt.count({ where: { fleetId, voidedAt: null } }),
    prisma.contribution.count({ where: { fleetId, voidedAt: null } }),
    prisma.membership.count({ where: { fleetId, isActive: true } }),
    prisma.invitation.count({ where: { fleetId, revokedAt: null } }),
    prisma.user.findUnique({ where: { id: userId }, select: { pinHash: true } }),
    prisma.pushSubscription.count({ where: { userId } }),
    fleetPaperAlerts(today),
    driverPaperAlerts(today),
  ]);

  const motorcycle = motorcycles.some((row) =>
    isInService(
      {
        enteredServiceOn: row.enteredServiceOn ? dateToBusinessDay(row.enteredServiceOn) : null,
        leftServiceOn: row.leftServiceOn ? dateToBusinessDay(row.leftServiceOn) : null,
      },
      today,
    ),
  );
  const driver = drivers > 0;
  // Signup already wrote workable terms; confirming them is optional polish.
  const operationDone = operation !== null;
  // Signup sets the first day to the opening day; moving it earlier is the
  // deliberate act that unlocks past days (Help → import).
  const openedOn = fleet.createdAt.toISOString().slice(0, 10);
  const startsOn = operation?.activityStartsOn?.toISOString().slice(0, 10) ?? openedOn;
  const booksStart = startsOn < openedOn;
  const billingAddress = Boolean(fleet.billingAddress?.trim());
  const opening = debts > 0;
  const capital = contributions > 0;
  const team = members > 1 || invitations > 0;
  const pin = user?.pinHash !== null && user?.pinHash !== undefined;
  const notifications = pushDevices > 0;
  // A paper nobody has recorded is the one the day keeps asking about; one
  // recorded and running out is a renewal, not setting up.
  const papers =
    motorcycle &&
    motorcyclePapers.every((alert) => alert.status !== "UNKNOWN") &&
    driverPapers.every((alert) => alert.status !== "UNKNOWN");
  const essentials = [operationDone, motorcycle, driver];
  // None of these blocks the first evening.
  const extras = [papers, booksStart, opening, capital, team, notifications, pin, billingAddress];

  return {
    operation: operationDone,
    motorcycle,
    driver,
    papers,
    booksStart,
    billingAddress,
    opening,
    capital,
    team,
    pin,
    notifications,
    complete: operationDone && motorcycle && driver,
    done: essentials.filter(Boolean).length,
    total: essentials.length,
    extrasDone: extras.filter(Boolean).length,
    extrasTotal: extras.length,
  };
}
