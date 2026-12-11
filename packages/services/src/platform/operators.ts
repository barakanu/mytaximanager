import { type Prisma, enterFleet, prisma, runWithFleet } from "@mtm/database";
import { refuseUnauthorised } from "../audit/authorization-denied";
import { setActor, setFleet } from "../shared/fleet-context";

/**
 * Who runs the platform, and the transactions they act in.
 *
 * An operator is an account named in `platform_operators` by the schema
 * owner's tool (`pnpm operator:grant`). The console opens to them alone, and
 * the database agrees: what a fleet may write changes only under an
 * operator's actor (`fleet_billing_is_the_platforms`), a payment is decided
 * only by one (`operator_decides`), and the cross-fleet reads refuse anyone
 * else (`refuse_unless_platform_operator`). The check here is the first of
 * those doors, not the only one.
 */

type Tx = Prisma.TransactionClient;

/** Whether this account runs the platform, now: a deactivated one does not. */
export async function isPlatformOperator(userId: string): Promise<boolean> {
  const row = await prisma.platformOperator.findUnique({
    where: { userId },
    select: { user: { select: { isActive: true } } },
  });
  return row?.user.isActive === true;
}

async function assertPlatformOperator(userId: string): Promise<void> {
  if (await isPlatformOperator(userId)) return;
  const membership = await prisma.membership.findFirst({
    where: { userId, isActive: true },
    select: { role: true, fleetId: true },
    orderBy: { createdAt: "asc" },
  });
  // The refusal is filed under the caller's seat when they hold one, and
  // under no fleet otherwise — never under another tenant's.
  if (membership) enterFleet(membership.fleetId);
  await refuseUnauthorised(
    {
      id: userId,
      role: membership?.role ?? "PARTNER",
      ...(membership ? { fleetId: membership.fleetId } : {}),
    },
    "platform-operator",
  );
}

/** A transaction acting as the operator, outside any fleet: the console's reads. */
export async function asOperator<T>(operatorId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  await assertPlatformOperator(operatorId);
  return prisma.$transaction(async (tx) => {
    await setActor(tx, operatorId);
    return work(tx);
  });
}

/** A transaction acting as the operator inside one fleet: what they change there. */
export async function asOperatorIn<T>(
  operatorId: string,
  fleetId: string,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  await assertPlatformOperator(operatorId);
  return runWithFleet(fleetId, () =>
    prisma.$transaction(async (tx) => {
      await setFleet(tx, fleetId);
      await setActor(tx, operatorId);
      return work(tx);
    }),
  );
}
