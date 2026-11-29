import type { Metadata } from "next";
import type { Route } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { Account, addDays, businessDayToDate, isFleetManager, membersOf } from "@mtm/domain";
import {
  cashbookBalances,
  cashflowTotals,
  calendarBounds,
  fleetBillingView,
  journal,
} from "@mtm/services";
import { PeriodPicker } from "@/components/layout/period-picker";
import { Page, PageHeader } from "@/components/ui/page";
import { accountBalance, CashbookStatement } from "@/features/cashbook/cashbook-statement";
import { CorrectionsMenu } from "@/features/cashbook/corrections-menu";
import { JournalSection } from "@/features/cashbook/journal-section";
import { OnThisDevice } from "@/features/offline/on-this-device";
import { ExportMenu } from "@/features/reporting/export-links";
import { accumulatedPage } from "@/lib/accumulated-pages";
import { sameYear } from "@/lib/day";
import { periodQuery, resolvePeriod } from "@/lib/period";
import { hrefWith } from "@/lib/routes";
import { firstParam, readSearchTerm } from "@/lib/search-params";
import { requireUser } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("cashbook");
  return { title: t("title") };
}

/**
 * The cash book: what is in the two accounts now, what the period moved, and
 * every movement as a row that opens the record it came from.
 *
 * The balance today comes first and largest — it is what the screen is opened
 * for — and stands apart from the period's statement beside it, because a
 * figure for today set among a past month's money in and out was read as that
 * month's.
 */
export default async function CashbookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const billing = await fleetBillingView(user.fleetId);
  const mayWrite = isFleetManager(user.role) && (billing?.mayWrite ?? false);
  const t = await getTranslations();
  const format = await getFormatter();

  const params = await searchParams;
  const { today, start } = await calendarBounds();
  const period = resolvePeriod(params, today, start);

  const requestedAccount = firstParam(params.account);
  const account = membersOf(Account).find((value) => value === requestedAccount);
  const through = firstParam(params.through);
  // Capped like the expenses' search: the term reaches the database as typed.
  const q = readSearchTerm(params.q);

  const [{ current, opening, closing }, flows, lines] = await Promise.all([
    // One journal scan for opening, closing and current — not three groupBys.
    cashbookBalances(addDays(period.from, -1), period.to),
    cashflowTotals(period.from, period.to, account),
    accumulatedPage(through, (request) =>
      journal({
        from: period.from,
        to: period.to,
        ...(account ? { account } : {}),
        ...(q ? { q } : {}),
        ...request,
      }),
    ),
  ]);

  // What this screen carries from one link to the next, named once. The paging
  // cursor is deliberately not in it: changing an account or a period starts
  // the journal again from the latest rows.
  const carried = { account, q: q || undefined };
  const query = { ...periodQuery(period), ...carried };

  const withParams = (changes: Record<string, string | undefined>): Route =>
    hrefWith("/cashbook", { ...query, ...changes });

  const range = format.dateTimeRange(
    businessDayToDate(period.from),
    businessDayToDate(period.to),
    "dayNumeric",
  );

  return (
    <Page>
      <PageHeader
        place="/cashbook"
        title={t("cashbook.title")}
        printLine={t("common.periodShown", { range })}
        actions={
          <>
            {mayWrite ? <CorrectionsMenu /> : null}
            <ExportMenu from={period.from} to={period.to} />
          </>
        }
        controls={<PeriodPicker path="/cashbook" period={period} today={today} extra={carried} />}
      />

      {mayWrite ? <OnThisDevice ownerId={user.id} /> : null}

      <CashbookStatement
        current={current}
        opening={opening}
        closing={closing}
        flows={flows}
        account={account}
        range={range}
      />

      <JournalSection
        lines={lines}
        account={account}
        q={q}
        through={through}
        // Ruled from the closing balance only when the page starts at the
        // period's end: no search keeping rows back, no newest rows left off.
        closing={!q && !lines.truncated ? accountBalance(closing, account) : undefined}
        withYear={!sameYear(period.from, period.to)}
        query={query}
        withParams={withParams}
      />
    </Page>
  );
}
