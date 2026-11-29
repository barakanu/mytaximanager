import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import { Account, membersOf } from "@mtm/domain";
import type { JournalEntry } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { FilterChip } from "@/components/ui/filter-chip";
import { LoadMore } from "@/components/ui/load-more";
import { EmptyState, Notice, SectionHeader } from "@/components/ui/page";
import { SearchForm } from "@/components/ui/search-form";
import { Segmented } from "@/components/ui/segmented";
import { type AccumulatedPage, MOST_ROWS } from "@/lib/accumulated-pages";
import { JournalDays } from "./journal-days";

/**
 * The journal: every movement of the period as a row that opens the record it
 * came from, filtered to one account or searched, paged by "load more".
 */
export async function JournalSection({
  lines,
  account,
  q,
  through,
  closing,
  withYear,
  query,
  withParams,
}: {
  /** The lines read so far, and where the next page starts. */
  lines: AccumulatedPage<JournalEntry>;
  account: Account | undefined;
  q: string;
  /** The last line the previous "load more" ended on. */
  through: string | undefined;
  /** The statement's closing balance for the account shown, when the page can be ruled from it. */
  closing: number | undefined;
  /** The year on a day's rule, when the period crosses one. */
  withYear: boolean;
  /** What the screen carries from one link to the next, for the search to keep. */
  query: Record<string, string | undefined>;
  /** This screen with some of its parameters changed. */
  withParams: (changes: Record<string, string | undefined>) => Route;
}) {
  const t = await getTranslations();
  const page = lines.rows;
  // The first line the last "load more" added: the one after `through`.
  const seen = through ? page.findIndex((entry) => entry.id === through) : -1;
  const firstNewRow = seen >= 0 ? page[seen + 1]?.id : undefined;

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title={t("cashbook.journal")}
        help={t("cashbook.appendOnlyNotice")}
        action={
          <Segmented
            label={t("field.account")}
            size="sm"
            options={[
              {
                key: "all",
                href: withParams({ account: undefined, through: undefined }),
                label: t("cashbook.allAccounts"),
                current: account === undefined,
              },
              ...membersOf(Account).map((value) => ({
                key: value,
                href: withParams({ account: value, through: undefined }),
                label: enumLabel(t, "account", value),
                current: account === value,
              })),
            ]}
          />
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchForm
          action="/cashbook"
          q={q}
          extra={{
            ...query,
            // The box itself carries `q`; a hidden copy would send it twice.
            q: undefined,
          }}
        />
        {/* The search in force, as a chip that lifts it: a term typed a screen
            ago is otherwise only visible in the box, above a list that seems
            to have lost most of its rows. */}
        {q ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="cashbook-filters">
            <FilterChip
              href={withParams({ q: undefined, through: undefined })}
              label={q}
              removeLabel={t("common.removeFilter", { filter: q })}
              testId="search-filter"
            />
          </div>
        ) : null}
      </div>

      {lines.truncated ? (
        <Notice tone="info">{t("common.latestRowsLeftOff", { count: MOST_ROWS })}</Notice>
      ) : null}

      {page.length === 0 ? (
        <EmptyState
          // A search that found nothing says so, with the term: "nothing
          // to show yet" under a search box reads as an empty journal.
          title={q ? t("common.noMatch", { term: q }) : t("common.emptyState")}
        />
      ) : (
        <JournalDays
          rows={page}
          closing={closing}
          withYear={withYear}
          firstNewRow={firstNewRow}
          showAccount={account === undefined}
        />
      )}

      <LoadMore
        next={lines.next ? withParams({ through: lines.next }) : null}
        back={through ? withParams({ through: undefined }) : null}
        shown={page.length}
      />
    </section>
  );
}
