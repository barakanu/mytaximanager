import type { Prisma } from "@mtm/database";
import { enterActor, enterFleet } from "@mtm/database";

export async function setFleet(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  fleetId: string,
): Promise<void> {
  enterFleet(fleetId);
  await tx.$executeRaw`SELECT set_config('app.fleet_id', ${fleetId}, true)`;
}

export async function setActor(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  userId: string,
): Promise<void> {
  enterActor(userId);
  await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
}
