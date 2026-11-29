import { getFormatter, getTranslations } from "next-intl/server";
import type { JournalEntry } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { Badge } from "@/components/ui/badge";
import { RecordRow } from "@/components/ui/record-row";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { LedgerLabel } from "@/features/ledger/record/ledger-label";
import { sourceCorrectsId } from "@/lib/journal";
import { sourceHref } from "@/lib/routes";
import { between, Joined } from "@/components/domain/row-parts";

/**
 * One journal line: what happened, on which account, and how much. When is
 * written once, on the rule of the day the line sits under.
 *
 * The line opens the record it came from, where it can be read in full. A
 * record's void sits with whatever shows that record whole: its own page for
 * every kind, because a journal line is only one of two legs.
 *
 * The account is a badge where there is room for one and part of the second
 * line where there is not: on a phone a badge beside the amount left the
 * label itself three words wide. Neither is drawn when the journal is already
 * filtered to one account, which the section's control names.
 */
export async function JournalRow({
  entry,
  showAccount,
}: {
  entry: JournalEntry;
  showAccount: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const accountLabel = enumLabel(t, "account", entry.account);
  const reversal = entry.reversesId !== null;
  // A reversal keeps its record's links, so it would read as a correction too;
  // it is the extourne, and the record's successor carries the other badge.
  const correctsId = reversal ? null : sourceCorrectsId(entry);
  // Written by hand rather than through `Joined`, because the account is a
  // fact of this line only on a phone: the separator before it has to hide
  // with it, or a dot is left dangling at the end of the line on a desk.
  const separator = between(t("common.separator"));

  return (
    <RecordRow
      testId="journal-row"
      href={sourceHref(entry) ?? undefined}
      muted={reversal}
      title={<LedgerLabel entry={entry} />}
      meta={
        // Only when there is something to say: an empty second line is a gap
        // under the label.
        entry.occurredOn || showAccount ? (
          <>
            {/* Posted after its own day was closed: the day it is about. */}
            {entry.occurredOn ? (
              <span data-testid="occurred-on">
                {t("closing.occurredOn", {
                  date: format.dateTime(entry.occurredOn, "dayNumericNoYear"),
                })}
              </span>
            ) : null}
            {showAccount ? (
              <span className="sm:hidden">
                {entry.occurredOn ? <span aria-hidden>{separator}</span> : null}
                {accountLabel}
              </span>
            ) : null}
          </>
        ) : undefined
      }
      badge={
        // Only when there is one to draw: `RecordRow` draws the slot, and the
        // gap before it, for anything it is handed — an empty fragment included.
        reversal || correctsId || showAccount ? (
          <span className="flex items-center gap-2">
            <CorrectionBadge reversesId={entry.reversesId} correctsId={correctsId} />
            {showAccount ? (
              <Badge tone={entry.account === "CASH" ? "neutral" : "info"} className="max-sm:hidden">
                {accountLabel}
              </Badge>
            ) : null}
          </span>
        ) : undefined
      }
      amount={<Money amount={entry.amount} signed />}
    />
  );
}

/**
 * One movement of both accounts as one line: a day's takings that went five
 * thousand to the cash box and one to the fund, a transfer from one to the
 * other. Read with both accounts, the book drew each leg as a line of its
 * own — a fleet's evening of takings was twelve lines for six motorcycles —
 * and a reader added the pairs up in their head. The line's figure is what
 * the movement did to the two accounts together (a transfer moves money
 * between them and changes neither total, so its size is written unsigned),
 * and how it split is the line under the label.
 */
export async function JournalMovementRow({
  legs,
  amount,
  internal,
}: {
  legs: readonly [JournalEntry, ...JournalEntry[]];
  amount: number;
  internal: boolean;
}) {
  if (legs.length === 1) return <JournalRow entry={legs[0]} showAccount />;
  const t = await getTranslations();
  const format = await getFormatter();
  const head = legs[0];
  const reversal = head.reversesId !== null;
  const correctsId = reversal ? null : sourceCorrectsId(head);
  const separator = between(t("common.separator"));

  return (
    <RecordRow
      testId="journal-row"
      href={sourceHref(head) ?? undefined}
      muted={reversal}
      title={<LedgerLabel entry={head} />}
      meta={
        <>
          {/* Posted after its own day was closed: the day it is about, first. */}
          {head.occurredOn ? (
            <span data-testid="occurred-on">
              {t("closing.occurredOn", {
                date: format.dateTime(head.occurredOn, "dayNumericNoYear"),
              })}
              <span aria-hidden>{separator}</span>
            </span>
          ) : null}
          {/* Each leg one unbreakable run; where the two do not fit one line
              the dot ends the first and the second opens its own. */}
          <Joined
            parts={[...legs]
              // The cash box first, as everywhere the two accounts are named.
              .sort((a, b) => (a.account === b.account ? 0 : a.account === "CASH" ? -1 : 1))
              .map((leg) => (
                <span key={leg.id} className="whitespace-nowrap">
                  {enumLabel(t, "account", leg.account)}{" "}
                  <Money amount={leg.amount} signed className="text-inherit" />
                </span>
              ))}
          />
        </>
      }
      badge={
        reversal || correctsId || internal ? (
          <span className="flex items-center gap-2">
            <CorrectionBadge reversesId={head.reversesId} correctsId={correctsId} />
            {internal ? <Badge tone="neutral">{t("ledgerKind.TRANSFER")}</Badge> : null}
          </span>
        ) : undefined
      }
      amount={internal ? <Money amount={amount} /> : <Money amount={amount} signed />}
    />
  );
}
