import { prisma } from "@mtm/database";
import { percentageOf } from "@mtm/domain";
import { paidOutByPartner } from "./payouts";

/**
 * The capital the partners put in, as the capital screen reads it: the money
 * they contributed and the motorcycles they brought in, at their purchase
 * price, for the fleet and for each partner.
 */

/** What one partner has put in, and what has come back to them since. */
export interface PartnerContribution {
  readonly partnerId: string;
  readonly name: string;
  /** Money contributed and motorcycles brought in, together. */
  readonly amount: number;
  /** The part of it that is motorcycles brought in: their purchase prices. */
  readonly inKind: number;
  /** What this partner has been paid out since. */
  readonly paidOut: number;
  readonly transfers: number;
  /** This partner's share of the capital, as a percentage, or null when nothing was put in. */
  readonly share: number | null;
}

/**
 * Capital put in by each partner, largest first: the money they contributed
 * and the motorcycles they brought in, at their purchase price. A motorcycle
 * brought in stays a contribution once sold: its price came in, and the
 * sale's proceeds are the fleet's.
 */
export async function contributionsByPartner(): Promise<PartnerContribution[]> {
  const [rows, brought] = await Promise.all([
    prisma.contribution.groupBy({
      by: ["partnerId"],
      where: { voidedAt: null },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    broughtInByPartner(),
  ]);
  const ids = [...new Set([...rows.map((row) => row.partnerId), ...brought.keys()])];

  const [partners, paidOut] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    paidOutByPartner(),
  ]);
  const nameById = new Map(partners.map((partner) => [partner.id, partner.name]));
  const cashById = new Map(rows.map((row) => [row.partnerId, row]));
  const amountOf = (id: string) => (cashById.get(id)?._sum.amount ?? 0) + (brought.get(id) ?? 0);
  const total = ids.reduce((sum, id) => sum + amountOf(id), 0);

  return ids
    .map((id) => {
      const amount = amountOf(id);
      return {
        partnerId: id,
        name: nameById.get(id) ?? "",
        amount,
        inKind: brought.get(id) ?? 0,
        paidOut: paidOut.get(id) ?? 0,
        transfers: cashById.get(id)?._count._all ?? 0,
        share: percentageOf(amount, total),
      };
    })
    .sort((a, b) => b.amount - a.amount);
}

/** The purchase prices of the motorcycles each partner brought in. */
async function broughtInByPartner(): Promise<Map<string, number>> {
  const rows = await prisma.motorcycle.groupBy({
    by: ["contributedById"],
    where: { contributedById: { not: null } },
    _sum: { purchasePrice: true },
  });
  return new Map(
    rows.flatMap((row) =>
      row.contributedById ? [[row.contributedById, row._sum.purchasePrice ?? 0] as const] : [],
    ),
  );
}

/** Capital put in: money contributed, and motorcycles brought in at their purchase price. */
export async function totalContributed(): Promise<number> {
  const [money, motorcycles] = await Promise.all([
    prisma.contribution.aggregate({ where: { voidedAt: null }, _sum: { amount: true } }),
    prisma.motorcycle.aggregate({
      where: { contributedById: { not: null } },
      _sum: { purchasePrice: true },
    }),
  ]);
  return (money._sum.amount ?? 0) + (motorcycles._sum.purchasePrice ?? 0);
}
