import type { References } from "../fleet/references";

/** What an attachment documents: one record, of one of the kinds below. */

/**
 * Exactly one of these is set; the database enforces it.
 *
 * This interface is the list of what a photograph can be about. Everything
 * below that reads a subject is tied back to it — `SubjectRow` for the columns
 * a stored row carries — and it extends `References`, whose lookups find the
 * record behind each column, so a seventh kind of subject is added there and
 * the compiler names the rest. It cannot name the schema, the CHECK constraint
 * or the route's own list, which are a migration's work and this file's second
 * half of the story.
 */
export interface AttachmentSubject extends References {
  readonly expenseId?: string | undefined;
  readonly revenueId?: string | undefined;
  readonly contributionId?: string | undefined;
  readonly motorcycleId?: string | undefined;
  readonly driverId?: string | undefined;
  /** A note in the logbook: the report, the receipt, the paper behind it. */
  readonly logEntryId?: string | undefined;
}

/** The same columns as a stored row carries them: every one present, unset ones null. */
export type SubjectRow = { readonly [Column in keyof AttachmentSubject]-?: string | null };

export function subjectColumns(subject: AttachmentSubject | SubjectRow): SubjectRow {
  return {
    expenseId: subject.expenseId ?? null,
    revenueId: subject.revenueId ?? null,
    contributionId: subject.contributionId ?? null,
    motorcycleId: subject.motorcycleId ?? null,
    driverId: subject.driverId ?? null,
    logEntryId: subject.logEntryId ?? null,
  };
}

export function countSubjects(subject: AttachmentSubject): number {
  return Object.values(subjectColumns(subject)).filter((value) => value !== null).length;
}

/** The columns that pick out one subject's attachments, or null for no subject. */
export function subjectFilter(subject: AttachmentSubject): Record<string, string> | null {
  const columns = subjectColumns(subject);
  const where = Object.fromEntries(
    Object.entries(columns).filter(([, value]) => value !== null),
  ) as Record<string, string>;
  return Object.keys(where).length === 0 ? null : where;
}
