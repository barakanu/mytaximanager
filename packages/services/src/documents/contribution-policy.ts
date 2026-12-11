import { isCapitalPartner, isFleetManager } from "@mtm/domain";
import type { Actor } from "../shared/actor";

/**
 * Who may write a partner's apport, said once: the contribution writers
 * refuse on it, and the capital screen asks it ahead of time so it never
 * offers a form the writer would turn down.
 */

/** A partner acts for themselves; the manager for anyone. */
export function mayActFor(actor: Actor, partnerId: string): boolean {
  return isFleetManager(actor.role) || actor.id === partnerId;
}

/** What the capital screen offers its reader, by the rules the writers enforce. */
export interface ContributionPolicy {
  /** Whether there is a partner the reader may record an apport for. */
  readonly mayContribute: boolean;
  /**
   * Where the reader's own place in the capital goes: `LEAD` for a partner,
   * who opens the screen to read it; `AFTER` the fleet's figures for a manager
   * who happens to have contributed; `NONE` for a manager who never did.
   */
  readonly ownPosition: "LEAD" | "AFTER" | "NONE";
}

/**
 * What the reader may do on the capital screen, and whether their own
 * position is shown and where.
 *
 * `mayContribute` asks the same question `recordContribution` refuses on — a
 * manager records for any partner, a partner their own apport — of the
 * partners there are, so the screen never offers a form the writer turns
 * down. `contributors` are the partners with an apport on the books.
 */
export function contributionPolicy(
  actor: Actor,
  partners: readonly { readonly id: string }[],
  contributors: readonly { readonly partnerId: string }[],
): ContributionPolicy {
  const partner = isCapitalPartner(actor.role);
  const contributed = contributors.some((entry) => entry.partnerId === actor.id);
  return {
    mayContribute: partners.some((candidate) => mayActFor(actor, candidate.id)),
    ownPosition: partner ? "LEAD" : contributed ? "AFTER" : "NONE",
  };
}
