import { Fragment } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { dateToBusinessDay } from "@mtm/domain";
import type { JournalEntry } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { EntityLink } from "@/components/ui/entity-link";
import { NewRowsItem } from "@/components/ui/load-more";
import { RecordDay, RecordList } from "@/components/ui/record-row";
import { formatDay } from "@/lib/day";
import { groupByDay, groupMovements } from "@/lib/journal";
import { JournalMovementRow, JournalRow } from "./journal-row";

/**
 * The journal ruled by day, each rule carrying the balance at the end of its
 * day: the statement's closing balance for the account shown, worked
 * backwards through the days on the page (`groupByDay`). `closing` is given
 * only when the page starts at the period's end — a search keeps rows back,
 * and a page whose newest rows were left off does not start there; either
 * would make the figure a guess, so neither draws one.
 */
export async function JournalDays({
  rows,
  closing,
  withYear,
  firstNewRow,
  showAccount,
}: {
  rows: readonly JournalEntry[];
  /** The balance at the end of the newest day on the page, when the page can vouch for it. */
  closing: number | undefined;
  /** The year on a day's rule, when the period crosses one. */
  withYear: boolean;
  /** The first line the last "load more" added. */
  firstNewRow: string | undefined;
  /** Whether each line names its account: not when the journal is filtered to one. */
  showAccount: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const days = groupByDay(
    rows,
    (entry) => dateToBusinessDay(entry.date),
    closing === undefined ? undefined : { closing, amountOf: (entry) => entry.amount },
  );

  return (
    <RecordList label={t("cashbook.journal")} testId="journal">
      {days.map((day) => (
        <Fragment key={day.day}>
          {/* Where the last "load more" landed: before the first line the
              reader had not seen — before its day's rule when that line opens
              a day, so the day is read with its rows. */}
          {day.rows[0]?.id === firstNewRow ? <NewRowsItem /> : null}
          <RecordDay
            testId="journal-day"
            label={
              <EntityLink entity={{ kind: "day", day: day.day }} tone="quiet">
                {formatDay(format, day.day, withYear ? "dayShortWeekdayYear" : "dayShortWeekday")}
              </EntityLink>
            }
            aside={
              day.balance === undefined ? undefined : (
                <>
                  {/* The long label where there is room for it, read
                      everywhere; the short one drawn on a phone only, for
                      the eye. */}
                  <span className="max-sm:sr-only">
                    {t("common.labelled", { label: t("cashbook.dayBalance") })}
                  </span>
                  <span aria-hidden className="sm:hidden">
                    {t("common.labelled", { label: t("cashbook.dayBalanceShort") })}
                  </span>{" "}
                  <span className="text-ink font-semibold" data-testid="day-balance">
                    <Money amount={day.balance} />
                  </span>
                </>
              )
            }
          />
          {showAccount
            ? // Both accounts: a movement's legs are one line (`JournalMovementRow`).
              groupMovements(day.rows).map((movement, index) => {
                const [head, ...rest] = movement.entries;
                if (!head) return null;
                return (
                  <Fragment key={movement.key}>
                    {index > 0 && movement.entries.some((leg) => leg.id === firstNewRow) ? (
                      <NewRowsItem />
                    ) : null}
                    <JournalMovementRow
                      legs={[head, ...rest]}
                      amount={movement.amount}
                      internal={movement.internal}
                    />
                  </Fragment>
                );
              })
            : day.rows.map((entry, index) => (
                <Fragment key={entry.id}>
                  {index > 0 && entry.id === firstNewRow ? <NewRowsItem /> : null}
                  <JournalRow entry={entry} showAccount={false} />
                </Fragment>
              ))}
        </Fragment>
      ))}
    </RecordList>
  );
}
