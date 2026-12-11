/** What dated coverage still lacks: a start or an end. */
export type PaperDateGap = "start" | "end";

/**
 * Which dates a paper still lacks.
 *
 * A missing paper lacks both. Nothing here invents a date: a gap is only the
 * absence of what was recorded.
 */
export function paperDateGaps(
  paper: { readonly issuedOn: string | null; readonly expiresOn: string | null } | null,
): PaperDateGap[] {
  const gaps: PaperDateGap[] = [];
  if (paper === null || paper.issuedOn === null) gaps.push("start");
  if (paper === null || paper.expiresOn === null) gaps.push("end");
  return gaps;
}
