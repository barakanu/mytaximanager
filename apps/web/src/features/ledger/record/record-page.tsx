import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import type { HistoryEvent } from "@mtm/services";
import type { AttachmentItem } from "@/features/documents/attachment-list";
import { ChangeHistory } from "@/features/audit/change-history";
import { LedgerLines, type LedgerLine } from "@/features/ledger/record/ledger-lines";
import { RecordAttachments } from "@/features/documents/record-attachments";
import { RecordedBy } from "@/components/domain/recorded-by";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { FactList } from "@/components/ui/stat";
import { VoidedNote } from "@/features/ledger/record/voided-note";

/**
 * The sections a record's own page is built from, in the order they are read.
 *
 * The lists no longer carry a correction, a photograph or a history on every
 * row: a row opens the record's page, and this is that page. Eight kinds of
 * record share it, so the parts are written once here and each page supplies
 * only what differs — its facts, its correction forms, the record it links to.
 *
 * 1. `RecordFacts`: the amount, drawn large, then the facts, who recorded it,
 *    and — for a voided record — when, by whom and why it was cancelled.
 * 2. `RecordDocuments`: the receipts and papers, open on the page rather than
 *    folded behind a count, because this page exists to hold them. Gone
 *    entirely for a reader who may add none and finds none.
 * 3. `RecordCorrections`: one card for the manager's three ways of changing a
 *    record, each still folded, so the page reads as a record and not as a form.
 * 4. `RecordTrail`: the journal lines and the change history, folded and
 *    quiet: read rarely, and the one place the books' own vocabulary shows.
 *
 * Every part renders on the server. The forms inside `RecordCorrections` and
 * the documents are client components the caller hands in.
 */

/** When a record was cancelled, by whom and why. */
export interface RecordVoid {
  readonly voidedAt: Date;
  readonly voidedBy: { readonly name: string } | null;
  readonly reason: string | null;
}

export function RecordFacts({
  amount,
  children,
  aside,
  recordedBy,
  voided,
}: {
  /** A `RecordAmount`, the first thing under the title. */
  amount: ReactNode;
  /** `Fact`s: the description list of what the record says. */
  children?: ReactNode;
  /** Anything read below the facts that is not one: a badge, a free note. */
  aside?: ReactNode;
  recordedBy: { readonly name: string } | null | undefined;
  voided?: RecordVoid | null;
}) {
  const t = useTranslations("record");
  return (
    <Card>
      <CardHeader title={t("facts")} />
      <CardBody className="flex flex-col gap-5 pt-3">
        {amount}
        {children ? <FactList>{children}</FactList> : null}
        {aside}
        {recordedBy || voided ? (
          <div className="flex flex-col gap-2 pt-4">
            <RecordedBy by={recordedBy} />
            {voided ? (
              <VoidedNote
                voidedAt={voided.voidedAt}
                voidedBy={voided.voidedBy}
                reason={voided.reason}
                className="rounded-control bg-fill text-ink-muted flex flex-col gap-1 px-4 py-3 text-sm"
              />
            ) : null}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

export function RecordDocuments({
  subject,
  day,
  initial,
  readOnly,
}: {
  /** Exactly one entry, naming the record the documents belong to. */
  subject: Record<string, string>;
  day: BusinessDay;
  initial: readonly AttachmentItem[];
  /** A reader who may open the documents but neither add nor withdraw one. */
  readOnly: boolean;
}) {
  const t = useTranslations("record");
  // Nothing to read and nothing the reader may add: no card at all. The same
  // rule the client component applies once it knows the device's own queue.
  if (readOnly && initial.length === 0) return null;
  return (
    <Card>
      <CardHeader title={t("documents")} />
      <CardBody className="pt-3">
        <RecordAttachments
          subject={subject}
          day={day}
          initial={initial}
          readOnly={readOnly}
          inline
        />
      </CardBody>
    </Card>
  );
}

/** The manager's corrections: an edit, a completion where one is owed, a void. */
export function RecordCorrections({ children }: { children: ReactNode }) {
  const t = useTranslations("record");
  return (
    <Card>
      <CardHeader title={t("correct")} />
      <CardBody className="flex flex-col gap-2 pt-3">{children}</CardBody>
    </Card>
  );
}

export function RecordTrail({
  lines = [],
  linesTestId,
  linesOpen = false,
  history,
  canRevert,
}: {
  /** The record's own journal lines; none for a record that posts nothing itself. */
  lines?: readonly LedgerLine[];
  linesTestId?: string;
  /** Open on first paint, for a record that is nothing but its lines. */
  linesOpen?: boolean;
  history: readonly HistoryEvent[];
  canRevert: boolean;
}) {
  const t = useTranslations("record");
  if (lines.length === 0 && history.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {lines.length > 0 ? (
        <div data-testid="record-journal">
          <Disclosure
            summary={t("ledgerLines")}
            tone="quiet"
            icon="cashbook"
            defaultOpen={linesOpen}
          >
            <LedgerLines lines={lines} {...(linesTestId ? { testId: linesTestId } : {})} />
          </Disclosure>
        </div>
      ) : null}
      {history.length > 0 ? (
        <ChangeHistory events={history} canRevert={canRevert} embedded title={t("history")} />
      ) : null}
    </div>
  );
}
