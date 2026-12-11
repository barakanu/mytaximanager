import type { Metadata } from "next";
import type { Route } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { businessDayToDate, isFleetManager } from "@mtm/domain";
import {
  calendarBounds,
  expenseTotal,
  expenseTotalsByCategory,
  expenseTotalsByMotorcycle,
  fleetBillingView,
  listExpenses,
  selectableMotorcycles,
} from "@mtm/services";
import { PeriodPicker } from "@/components/layout/period-picker";
import { Page, PageHeader } from "@/components/ui/page";
import { SearchForm } from "@/components/ui/search-form";
import { type Breakdown, ExpenseBreakdowns } from "@/features/expenses/expense-breakdowns";
import { ExpenseFilters } from "@/features/expenses/expense-filters";
import { ExpenseActions } from "@/features/expenses/expense-actions";
import { ExpenseList } from "@/features/expenses/expense-list";
import { ExpenseTotals } from "@/features/expenses/expense-totals";
import { accumulatedPage } from "@/lib/accumulated-pages";
import { expenseScopeQuery, readExpenseScope } from "@/lib/expense-scope";
import { periodQuery, resolvePeriod } from "@/lib/period";
import { hrefWith } from "@/lib/routes";
import { firstParam } from "@/lib/search-params";
import { requireUser } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("expense");
  return { title: t("many") };
}

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Partners read every cost and its receipt; only the manager records or
  // corrects one — and does both on pages of their own now, so this screen
  // is a list and its figures whoever reads it.
  const user = await requireUser();
  const billing = await fleetBillingView(user.fleetId);
  const mayWrite = isFleetManager(user.role) && (billing?.mayWrite ?? false);
  const t = await getTranslations();
  const format = await getFormatter();

  const params = await searchParams;
  const { today, start } = await calendarBounds();
  // The month, like the cash book: the two screens answer for the same window
  // unless the reader changes it, and a quarter of expenses beside a month of
  // takings was a comparison nobody had asked for.
  const period = resolvePeriod(params, today, start);
  const { from, to } = period;
  const through = firstParam(params.through);
  const breakdown: Breakdown =
    firstParam(params.breakdown) === "motorcycle" ? "motorcycle" : "category";
  // A bar of either breakdown narrows the list to its category or motorcycle;
  // each breakdown then shows the other dimension within that filter. The
  // search narrows all of them, and the export with them.
  const scope = readExpenseScope(params);
  const { category, motorcycleId, q = "" } = scope;
  const search = q ? { q } : {};
  const narrowed = category !== undefined || motorcycleId !== undefined;

  // The total above the list is the period's within every filter, asked of
  // the service rather than added up from what the list happens to show.
  const [page, { total, count }, byCategory, byMotorcycle, motorcycles] = await Promise.all([
    accumulatedPage(through, (request) =>
      listExpenses({ from, to, includeVoided: true, ...scope, ...request }),
    ),
    expenseTotal(from, to, scope),
    expenseTotalsByCategory(from, to, {
      ...(motorcycleId === undefined ? {} : { motorcycleId }),
      ...search,
    }),
    expenseTotalsByMotorcycle(from, to, { ...(category ? { category } : {}), ...search }),
    selectableMotorcycles(today),
  ]);

  const filterQuery = expenseScopeQuery(scope);

  // What this screen carries from one link to the next, named once. The paging
  // cursor is deliberately not in it: changing a filter or a period starts the
  // list again from the latest rows.
  const query = {
    ...periodQuery(period),
    ...filterQuery,
    ...(breakdown === "motorcycle" ? { breakdown } : {}),
  };

  const withParams = (changes: Record<string, string | undefined>): Route =>
    hrefWith("/expenses", { ...query, ...changes });

  return (
    <Page>
      <PageHeader
        place="/expenses"
        title={t("expense.many")}
        printLine={t("common.periodShown", {
          range: format.dateTimeRange(businessDayToDate(from), businessDayToDate(to), "dayNumeric"),
        })}
        actions={<ExpenseActions isManager={mayWrite} from={from} to={to} filters={filterQuery} />}
        controls={
          <div className="flex flex-wrap items-start gap-3">
            <PeriodPicker path="/expenses" period={period} today={today} extra={query} />
            <SearchForm
              action="/expenses"
              q={q}
              extra={{
                ...query,
                // The box itself carries `q`; a hidden copy would send it twice.
                q: undefined,
              }}
              className="sm:max-w-sm"
            />
          </div>
        }
      />

      <ExpenseFilters
        category={category}
        motorcycleId={motorcycleId}
        q={q}
        byMotorcycle={byMotorcycle}
        motorcycles={motorcycles}
        withParams={withParams}
      />

      <ExpenseTotals total={total} count={count} />

      {/* What the total is made of, before the lines it adds up: by category
          or by motorcycle, each bar narrowing the list under it. */}
      <ExpenseBreakdowns
        byCategory={byCategory}
        byMotorcycle={byMotorcycle}
        breakdown={breakdown}
        category={category}
        motorcycleId={motorcycleId}
        withParams={withParams}
      />

      {/* The search is the list's own: it narrows the lines, not the period. */}
      <SearchForm
        action="/expenses"
        q={q}
        extra={{
          ...query,
          q: undefined,
        }}
        className="sm:max-w-sm print:hidden"
      />

      <ExpenseList
        page={page}
        through={through}
        q={q}
        narrowed={narrowed}
        isManager={mayWrite}
        ownerId={user.id}
        withParams={withParams}
      />
    </Page>
  );
}
