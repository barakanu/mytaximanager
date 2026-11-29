/**
 * A signed-in account asked for an act its role may not perform.
 *
 * Kept beside `access.ts` but in its own module so the role gates
 * (`assertFleetManager`, `assertActiveManager`) and every other refusal that
 * is a true authorization miss can write without importing the rest of the
 * access catalogue — and without naming `Actor`, which would cycle through
 * `shared/actor.ts`.
 */

import { prisma } from "@mtm/database";
import type { Role } from "@mtm/domain";
import { notAuthorised } from "@mtm/domain/errors";
import { recordAuditEvent } from "./events";

/**
 * Writes `AUTHORIZATION_DENIED` then throws. The gate name is enough to find
 * the path; never a request body or a secret.
 */
/** Record the miss, then refuse — one sentence for every real authorization gate. */
export async function refuseUnauthorised(
  actor: { readonly id: string; readonly fleetId?: string; readonly role: Role },
  gate: string,
): Promise<never> {
  await recordAuditEvent(prisma, {
    actorId: actor.id,
    actorRole: actor.role,
    action: "AUTHORIZATION_DENIED",
    entityType: "User",
    entityId: actor.id,
    // A refusal of someone who holds no seat is filed under no fleet.
    fleetId: actor.fleetId ?? null,
    after: { gate },
  });
  throw notAuthorised();
}
