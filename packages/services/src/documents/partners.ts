import type { Prisma } from "@mtm/database";
import { isCapitalPartner } from "@mtm/domain";
import { invalidInput, notFound } from "@mtm/domain/errors";

/**
 * Refuses money recorded in the name of someone who is not an active partner.
 *
 * Capital comes from a partner and payouts go to one. Recorded against the
 * manager's own account, or a partner whose account was closed, it would move
 * an ownership share nobody holds. The database refuses the same thing
 * (`check_partner_is_active`); asked here first, the refusal carries a
 * catalogue key rather than a trigger's sentence.
 */
export async function assertActivePartner(
  client: Prisma.TransactionClient,
  partnerId: string,
  document: "contribution" | "payout",
  fleetId: string,
): Promise<void> {
  const membership = await client.membership.findUnique({
    where: { fleetId_userId: { fleetId, userId: partnerId } },
    select: { role: true, isActive: true, user: { select: { isActive: true } } },
  });
  const contribution = document === "contribution";
  if (!membership) throw notFound(contribution ? "contribution.partner" : "payout.partner");
  if (!membership.user.isActive || !membership.isActive || !isCapitalPartner(membership.role)) {
    throw invalidInput(
      contribution ? "contribution.notAPartner" : "payout.notAPartner",
      `A ${document} is only recorded for an active partner`,
    );
  }
}
