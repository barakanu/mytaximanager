import { FleetStatus, MAX_TRIAL_EXTENSION_DAYS } from "@mtm/domain";
import { conflict, invalidInput } from "@mtm/domain/errors";
import { recordAuditEvent, snapshotFor, systemReason } from "../audit/events";
import { recordAccountNotice } from "../notifications/account-notices";
import { appOrigin, sendPlatformMail } from "../notifications/platform-mail";
import { FLEET_BILLING, lockedFleet } from "./fleet-lock";
import { asOperatorIn } from "./operators";
import { managersOf } from "./payment-mail";

/**
 * What an operator does about a fleet's access, apart from money: more days
 * on a trial, writing suspended, writing reopened. Reading is never touched.
 */

/**
 * Gives a fleet on trial more days, counted from today or from the trial's
 * end, and tells its managers.
 */
export async function extendTrial(
  operatorId: string,
  fleetId: string,
  days: number,
  now = new Date(),
): Promise<{ readonly trialEndsAt: Date }> {
  if (!Number.isInteger(days) || days < 1 || days > MAX_TRIAL_EXTENSION_DAYS) {
    throw invalidInput("billing.extensionRange", "Extend by 1 to 90 days", {
      field: "days",
      max: MAX_TRIAL_EXTENSION_DAYS,
    });
  }
  const extended = await asOperatorIn(operatorId, fleetId, async (tx) => {
    const fleet = await lockedFleet(tx, fleetId);
    if (fleet.status !== FleetStatus.TRIAL) {
      throw conflict("billing.notOnTrial", "Only a fleet on trial has a trial to extend");
    }
    const from = Math.max(now.getTime(), fleet.trialEndsAt?.getTime() ?? now.getTime());
    const trialEndsAt = new Date(from + days * 86_400_000);
    const updated = await tx.fleet.update({
      where: { id: fleetId },
      data: { trialEndsAt },
      select: FLEET_BILLING,
    });
    await recordAuditEvent(tx, {
      fleetId,
      actorId: operatorId,
      action: "UPDATE",
      entityType: "Fleet",
      entityId: fleetId,
      lineageId: fleetId,
      reason: systemReason("trialExtended"),
      before: snapshotFor("Fleet", fleet),
      after: snapshotFor("Fleet", updated),
    });
    return { trialEndsAt, fleet: fleet.name, managers: await managersOf(tx, fleetId) };
  });
  // The managers learn it from the platform, in their own language.
  await Promise.all(
    extended.managers.map((manager) =>
      sendPlatformMail("trialExtended", manager.email, manager.locale, {
        name: manager.name,
        fleet: extended.fleet,
        date: new Intl.DateTimeFormat(manager.locale, { dateStyle: "long" }).format(
          extended.trialEndsAt,
        ),
        app: appOrigin(),
      }),
    ),
  );
  await Promise.all(
    extended.managers.map((manager) =>
      recordAccountNotice({
        userId: manager.id,
        kind: "trialExtended",
        dedupeKey: `trial:${manager.id}:${extended.trialEndsAt.toISOString()}`,
        href: "/billing",
        fleetName: extended.fleet,
        throughOn: extended.trialEndsAt,
      }),
    ),
  );
  return { trialEndsAt: extended.trialEndsAt };
}

/** Closes writing; everything recorded stays readable. */
export async function suspendFleet(operatorId: string, fleetId: string): Promise<void> {
  await asOperatorIn(operatorId, fleetId, async (tx) => {
    const fleet = await lockedFleet(tx, fleetId);
    if (fleet.status === FleetStatus.SUSPENDED) return;
    const updated = await tx.fleet.update({
      where: { id: fleetId },
      data: { status: FleetStatus.SUSPENDED },
      select: FLEET_BILLING,
    });
    await recordAuditEvent(tx, {
      fleetId,
      actorId: operatorId,
      action: "DEACTIVATE",
      entityType: "Fleet",
      entityId: fleetId,
      reason: systemReason("fleetSuspended"),
      before: snapshotFor("Fleet", fleet),
      after: snapshotFor("Fleet", updated),
    });
  });
}

/**
 * Lifts a suspension: back to the paid period it had, or to its trial when it
 * never paid. Whether that opens writing is still the dates' to say.
 */
export async function reopenFleet(operatorId: string, fleetId: string): Promise<void> {
  await asOperatorIn(operatorId, fleetId, async (tx) => {
    const fleet = await lockedFleet(tx, fleetId);
    if (fleet.status !== FleetStatus.SUSPENDED) {
      throw conflict("billing.notSuspended", "Only a suspended fleet is reopened");
    }
    const status =
      fleet.paidThroughOn === null && fleet.trialEndsAt !== null
        ? FleetStatus.TRIAL
        : FleetStatus.ACTIVE;
    const updated = await tx.fleet.update({
      where: { id: fleetId },
      data: { status },
      select: FLEET_BILLING,
    });
    await recordAuditEvent(tx, {
      fleetId,
      actorId: operatorId,
      action: "REACTIVATE",
      entityType: "Fleet",
      entityId: fleetId,
      reason: systemReason("fleetReopened"),
      before: snapshotFor("Fleet", fleet),
      after: snapshotFor("Fleet", updated),
    });
  });
}
