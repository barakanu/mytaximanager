import type { Prisma } from "@mtm/database";
import { notFound } from "@mtm/domain/errors";

/**
 * What every console act on a fleet shares: the fleet row it reads and writes,
 * held for the length of the decision, and the calendar days it speaks in.
 */

export type Tx = Prisma.TransactionClient;

export function utcToday(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function dateOf(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export function cleanText(value: string | null | undefined, max: number): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

export const FLEET_BILLING = {
  id: true,
  name: true,
  reference: true,
  status: true,
  trialEndsAt: true,
  paidThroughOn: true,
  contactPhone: true,
  billingAddress: true,
  termsAcceptedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function lockedFleet(tx: Tx, fleetId: string) {
  // One decision at a time per fleet: two confirmations racing would both
  // read the same paid-through day and both extend from it.
  await tx.$executeRaw`SELECT 1 FROM fleets WHERE id = ${fleetId}::uuid FOR UPDATE`;
  const fleet = await tx.fleet.findUnique({ where: { id: fleetId }, select: FLEET_BILLING });
  if (!fleet) throw notFound("admin.fleet");
  return fleet;
}
