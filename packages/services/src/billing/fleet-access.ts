import { prisma } from "@mtm/database";
import { FleetStatus, PaymentStatus, fleetCanWrite } from "@mtm/domain";

/**
 * Whether a fleet may write its books, and what the shell says about it.
 *
 * Read on every write (`assertFleetMayWrite`) and by the two banners of the
 * shell. What a fleet pays and the payments it declared are
 * `subscription.ts`; what an operator does about them is `../platform`.
 *
 * A declaration waiting for confirmation keeps writing open when the trial or
 * paid period has lapsed — not when an operator has suspended the fleet.
 */

async function hasPendingDeclaration(fleetId: string): Promise<boolean> {
  const pending = await prisma.subscriptionPayment.count({
    where: { fleetId, status: PaymentStatus.DECLARED },
  });
  return pending > 0;
}

/** Whether the fleet may write its books right now. */
export async function fleetMayWrite(fleetId: string, now = new Date()): Promise<boolean> {
  const fleet = await prisma.fleet.findUnique({
    where: { id: fleetId },
    select: { status: true, trialEndsAt: true, paidThroughOn: true },
  });
  if (!fleet) return false;
  if (fleetCanWrite(fleet, now)) return true;
  if (fleet.status === FleetStatus.SUSPENDED) return false;
  return hasPendingDeclaration(fleetId);
}

/** What the billing banners and the rail need to say. */
export async function fleetBillingView(
  fleetId: string,
  now = new Date(),
): Promise<{
  readonly status: (typeof FleetStatus)[keyof typeof FleetStatus];
  readonly trialEndsAt: Date | null;
  readonly paidThroughOn: Date | null;
  readonly mayWrite: boolean;
  /** Trial or paid period has lapsed, and a declaration is still waiting. */
  readonly pendingDeclaration: boolean;
  readonly name: string;
  readonly reference: string;
} | null> {
  const fleet = await prisma.fleet.findUnique({
    where: { id: fleetId },
    select: { name: true, reference: true, status: true, trialEndsAt: true, paidThroughOn: true },
  });
  if (!fleet) return null;
  const subscribed = fleetCanWrite(fleet, now);
  const pendingDeclaration =
    !subscribed && fleet.status !== FleetStatus.SUSPENDED && (await hasPendingDeclaration(fleetId));
  return {
    name: fleet.name,
    reference: fleet.reference,
    status: fleet.status,
    trialEndsAt: fleet.trialEndsAt,
    paidThroughOn: fleet.paidThroughOn,
    mayWrite: subscribed || pendingDeclaration,
    pendingDeclaration,
  };
}
