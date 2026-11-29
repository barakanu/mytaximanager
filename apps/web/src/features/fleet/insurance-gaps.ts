import { paperDateGaps, type PaperDateGap } from "./papers/paper-date-gaps";

/** What an insurance still lacks: a start, an end, or a payment. */
export type InsuranceGap = PaperDateGap | "payment";

/**
 * Which parts of an insurance are still unwritten.
 *
 * Dates come from the paper in force, the payment from a live insurance
 * expense. A missing paper lacks both dates. Nothing here invents a date
 * or an amount: a gap is only the absence of what was recorded.
 */
export function insuranceGaps(
  paper: { readonly issuedOn: string | null; readonly expiresOn: string | null } | null,
  paid: boolean,
): InsuranceGap[] {
  const gaps: InsuranceGap[] = [...paperDateGaps(paper)];
  if (!paid) gaps.push("payment");
  return gaps;
}
