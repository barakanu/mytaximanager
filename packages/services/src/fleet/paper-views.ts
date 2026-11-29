import {
  type BusinessDay,
  PAPER_STATUS_SEVERITY,
  type PaperCoverage,
  type PaperStatus,
  businessDayToDate,
  dateToBusinessDay,
  paperStatus,
} from "@mtm/domain";

/**
 * Shared paper read shapes: motorcycle and driver papers store the same
 * body and draw the same book and alerts; only the owner and the kind list
 * differ. Writers stay in `papers.ts` and `driver-papers.ts`.
 */

/** The fields a paper form writes, kind and owner aside. */
export function paperFieldsFromInput(input: {
  readonly kind: string;
  readonly label?: string | null | undefined;
  readonly issuedOn?: BusinessDay | null | undefined;
  readonly expiresOn?: BusinessDay | null | undefined;
  readonly reference?: string | null | undefined;
  readonly notes?: string | null | undefined;
}): {
  readonly kind: string;
  readonly label: string | null;
  readonly issuedOn: Date | null;
  readonly expiresOn: Date | null;
  readonly reference: string | null;
  readonly notes: string | null;
} {
  return {
    kind: input.kind,
    // The schema requires a label for OTHER and the form only asks for one
    // then; a label sent with a named kind is noise, not a fact.
    label: input.kind === "OTHER" ? (input.label ?? null) : null,
    issuedOn: input.issuedOn ? businessDayToDate(input.issuedOn) : null,
    expiresOn: input.expiresOn ? businessDayToDate(input.expiresOn) : null,
    reference: input.reference ?? null,
    notes: input.notes ?? null,
  };
}

/** Calendar and free-text fields as screens read them. */
export function paperBodyFromRow(row: {
  readonly label: string | null;
  readonly issuedOn: Date | null;
  readonly expiresOn: Date | null;
  readonly reference: string | null;
  readonly notes: string | null;
}): {
  readonly label: string | null;
  readonly issuedOn: BusinessDay | null;
  readonly expiresOn: BusinessDay | null;
  readonly reference: string | null;
  readonly notes: string | null;
} {
  return {
    label: row.label,
    issuedOn: row.issuedOn ? dateToBusinessDay(row.issuedOn) : null,
    expiresOn: row.expiresOn ? dateToBusinessDay(row.expiresOn) : null,
    reference: row.reference,
    notes: row.notes,
  };
}

/** Papers in force and the papers they replaced. */
export function paperBookOf<K extends string>(
  papers: readonly {
    readonly id: string;
    readonly kind: K;
    readonly expiresOn: BusinessDay | null;
    readonly label: string | null;
  }[],
  current: readonly PaperCoverage<K>[],
  today: BusinessDay,
  warnDays: number,
): {
  readonly current: readonly PaperCoverage<K>[];
  readonly earlier: readonly PaperCoverage<K>[];
} {
  const inForce = new Set(current.map((state) => state.paperId));
  return {
    current,
    earlier: papers
      .filter((paper) => !inForce.has(paper.id))
      .map((paper) => ({
        kind: paper.kind,
        status: paperStatus(paper.expiresOn, today, warnDays),
        expiresOn: paper.expiresOn,
        paperId: paper.id,
        label: paper.label,
      })),
  };
}

/** Expired, expiring, or an expected kind with no known term. */
export function isWorryingPaperState(
  status: PaperStatus,
  kind: string,
  expectedKinds: readonly string[],
): boolean {
  return (
    status === "EXPIRED" ||
    status === "EXPIRING" ||
    (status === "UNKNOWN" && expectedKinds.includes(kind))
  );
}

/** Worst status first; callers add their own tie-breakers. */
export function comparePaperAlertSeverity(
  a: { readonly status: PaperStatus },
  b: { readonly status: PaperStatus },
): number {
  return PAPER_STATUS_SEVERITY[a.status] - PAPER_STATUS_SEVERITY[b.status];
}
