import type { Route } from "next";
import { Fragment } from "react";
import { getTranslations } from "next-intl/server";
import type { ExpenseRecord } from "@mtm/services";
import { LoadMore, NewRowsItem } from "@/components/ui/load-more";
import { EmptyState, Notice } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { OnThisDevice } from "@/features/offline/on-this-device";
import { type AccumulatedPage, MOST_ROWS } from "@/lib/accumulated-pages";
import { ExpenseRow } from "./expense-row";

/**
 * The period's expenses within the filters, newest first, cancelled ones
 * included and struck through, paged by "load more".
 */
export async function ExpenseList({
  page,
  through,
  q,
  narrowed,
  isManager,
  ownerId,
  withParams,
}: {
  /** The rows read so far, and where the next page starts. */
  page: AccumulatedPage<ExpenseRecord>;
  /** The last row the previous "load more" ended on. */
  through: string | undefined;
  q: string;
  /** A category or a motorcycle filter is in force. */
  narrowed: boolean;
  isManager: boolean;
  ownerId: string;
  /** This screen with some of its parameters changed. */
  withParams: (changes: Record<string, string | undefined>) => Route;
}) {
  const t = await getTranslations();
  const expenses = page.rows;

  return (
    <section className="flex flex-col gap-3" aria-label={t("expense.many")}>
      {/* Above the list it is missing from: an entry still on the phone
        reads as "not arrived yet" rather than "not recorded". */}
      {isManager ? <OnThisDevice ownerId={ownerId} kinds={["expense"]} /> : null}

      {page.truncated ? (
        <Notice tone="info">{t("common.latestRowsLeftOff", { count: MOST_ROWS })}</Notice>
      ) : null}

      {expenses.length === 0 ? (
        // What is empty: the search, the filters, or the period — and, for
        // the period, what this reader can do about it. A partner was told
        // to record the first expense, which they cannot.
        <EmptyState
          title={
            q
              ? t("common.noMatch", { term: q })
              : narrowed
                ? t("expense.noneMatching")
                : t("expense.noneInPeriod")
          }
          description={
            q || narrowed
              ? undefined
              : isManager
                ? t("expense.noneInPeriodHelp")
                : t("expense.noneInPeriodReadHelp")
          }
        />
      ) : (
        <RecordList label={t("expense.many")} testId="expense-list">
          {expenses.map((expense, index) => (
            <Fragment key={expense.id}>
              {/* Where the last "load more" landed: before the row that
                follows the last one the reader had already seen. */}
              {index > 0 && expenses[index - 1]?.id === through ? <NewRowsItem /> : null}
              <ExpenseRow expense={expense} />
            </Fragment>
          ))}
        </RecordList>
      )}

      <LoadMore
        next={page.next ? withParams({ through: page.next }) : null}
        back={through ? withParams({ through: undefined }) : null}
        shown={expenses.length}
      />
    </section>
  );
}
