import { enterFleet } from "@mtm/database";
import { type Role, isFleetManager } from "@mtm/domain";
import { subscriptionRequired } from "@mtm/domain/errors";
import { refuseUnauthorised } from "../audit/authorization-denied";
import { fleetMayWrite } from "../billing/fleet-access";

/**
 * The person a service acts for. Every service a person can reach takes one
 * and refuses the wrong role itself, rather than trusting its caller.
 */
export type Actor = { readonly id: string; readonly fleetId: string; readonly role: Role };

/**
 * Refuses anyone who does not record the fleet's day.
 *
 * Every money document but a partner's own contribution, every movement
 * between the accounts, a closing, the operating defaults and a revert are the
 * manager's to write — or a managing partner's, who holds the same powers. The
 * web app asks the same question first, to decide what a person is shown; this
 * is the answer that decides what happens. A refusal is written on the trail
 * before the throw, so a 403 is not only an HTTP status.
 *
 * Also refuses when the fleet's trial has ended and writing is not paid for
 * (`fleetCanWrite`).
 */
/**
 * Refuses when the fleet's trial has ended and writing is not paid for.
 *
 * Used by partners (contributions) and managers alike: the books stay
 * readable, but nothing new is posted until billing is active again.
 */
export async function assertFleetMayWrite(actor: Actor): Promise<void> {
  enterFleet(actor.fleetId);
  if (!(await fleetMayWrite(actor.fleetId))) {
    throw subscriptionRequired();
  }
}

export async function assertFleetManager(actor: Actor): Promise<void> {
  enterFleet(actor.fleetId);
  if (!isFleetManager(actor.role)) {
    await refuseUnauthorised(actor, "fleet-manager");
  }
  await assertFleetMayWrite(actor);
}
