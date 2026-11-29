import type { ComponentProps, ReactNode } from "react";
import type { Route } from "next";
import type { getTranslations } from "next-intl/server";
import type { MessageKey } from "@mtm/platform/i18n";
import type { AuditEntityType } from "@mtm/services";
import type { SignedInUser } from "@/lib/session";
import type { RecordHeader } from "@/features/ledger/record/record-header";
import type {
  RecordDocuments,
  RecordFacts,
  RecordTrail,
  RecordVoid,
} from "@/features/ledger/record/record-page";

/**
 * What one kind of money record says on its own page, for `MoneyRecordPage`.
 *
 * Eight pages — an apport, a distribution, a debt, a repayment, an expense, a
 * day's takings, a sale, a movement between the accounts — were the same
 * hundred lines each: read
 * the reader and the record, follow a voided id to its successor, fetch the
 * history, then header, lineage, facts, documents, corrections, trail. The
 * page does that once; a kind says only what differs: how its record is
 * read, what it is called, which facts it lists and who may correct it how.
 */

/** The reader, and what the page has already read for every kind. */
interface RecordContext {
  /** The id the route named: a document's, or a movement's group. */
  readonly id: string;
  readonly user: SignedInUser;
  /** Whether the reader keeps the books (`isFleetManager`). */
  readonly manager: boolean;
  /** The root translator, as `getTranslations()` returns it. */
  readonly t: Awaited<ReturnType<typeof getTranslations<never>>>;
}

/** The lineage columns of a money document a correction can replace. */
interface Lineage {
  readonly id: string;
  readonly lineageId: string;
  readonly voidedAt: Date | null;
  readonly correctsId: string | null;
}

/** What the page draws for one record, section by section. */
interface RecordView {
  /** Its kind, title, day, the way back to the list it belongs to, and what sits opposite. */
  readonly header: Omit<ComponentProps<typeof RecordHeader>, "voided">;
  /** When, by whom and why the record was cancelled; null while it stands. */
  readonly voided: RecordVoid | null;
  readonly facts: Omit<ComponentProps<typeof RecordFacts>, "voided">;
  /** The receipts and papers, for a kind that holds any. */
  readonly documents?: ComponentProps<typeof RecordDocuments>;
  /** The records that hang off this one — a debt's repayments — before the corrections. */
  readonly related?: ReactNode;
  /** The correction forms and the void, or null when the reader may not use them. */
  readonly corrections: ReactNode;
  readonly trail: Omit<ComponentProps<typeof RecordTrail>, "history">;
}

export interface MoneyRecordKind<Row> {
  /** The tab's title: which kind of record the page shows. */
  readonly titleKey: MessageKey;
  /** The audit entity its history is kept under. */
  readonly entity: AuditEntityType;
  /** Reads the record the route names; a NOT_FOUND is the 404 (`loadRecord`). */
  load(id: string): Promise<Row>;
  /**
   * For a money document a correction can replace: its page, and its lineage
   * columns. A voided one then opens its live successor, and the lineage
   * banner links both ways. Absent for a movement, which is voided but never
   * corrected, and whose history is kept under its group.
   */
  readonly document?: {
    href(id: string): Route;
    lineage(record: Row): Lineage;
  };
  /** The page's sections for this record, with whatever else they need read. */
  view(record: Row, context: RecordContext): Promise<RecordView>;
}

/**
 * A kind, with its record's type read off `load`: the descriptor's other
 * members are then typed by what the service returns, with nothing to name.
 */
export function recordKind<Row>(kind: MoneyRecordKind<Row>): MoneyRecordKind<Row> {
  return kind;
}
