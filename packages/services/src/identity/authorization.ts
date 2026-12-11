import type { Prisma } from "@mtm/database";
import { enterFleet } from "@mtm/database";
import { isFleetManager } from "@mtm/domain";
import { refuseUnauthorised } from "../audit/authorization-denied";
import type { Actor } from "../shared/actor";

/**
 * Who may act on another person's account.
 *
 * Every account, connection and session service a person triggers takes the
 * `Actor` and refuses the wrong role itself; the web's own guard only decides what
 * the person is shown. Acting on one's own account needs no role — the
 * session already says whose it is — so the helpers below are for the acts
 * that reach someone else: opening, closing, erasing, resetting and reading
 * another account.
 */

/**
 * Refuses unless the actor is, in the database and now, an active fleet
 * manager.
 *
 * The session's role is read first, so a partner is turned away without a
 * query. The row is read after it, on the caller's client: inside the
 * transaction that writes, a demotion or a deactivation landing while the
 * request was on its way is seen, and an account whose access was withdrawn —
 * erased accounts included, which are inactive by construction — acts for
 * nobody.
 */
export async function assertActiveManager(
  client: Pick<Prisma.TransactionClient, "user">,
  actor: Actor,
): Promise<void> {
  enterFleet(actor.fleetId);
  if (!isFleetManager(actor.role)) {
    await refuseUnauthorised(actor, "active-manager");
  }
  const row = await client.user.findUnique({
    where: { id: actor.id },
    select: {
      isActive: true,
      memberships: {
        where: { fleetId: actor.fleetId, isActive: true },
        select: { role: true },
        take: 1,
      },
    },
  });
  if (!row?.isActive || !isFleetManager(row.memberships[0]?.role ?? "PARTNER")) {
    await refuseUnauthorised(actor, "active-manager");
  }
}
