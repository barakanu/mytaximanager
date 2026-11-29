import type { Route } from "next";
import { useTranslations } from "next-intl";
import type { ExpenseCategory } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { BarList } from "@/components/chart/bar-list";
import { SERIES } from "@/components/chart/tokens";
import { Money } from "@/components/domain/money";
import { TallyRow } from "@/components/ui/tally";

/** What a line takes off a sum, written with its sign — and a zero with none. */
export function negated(amount: number): number {
  return amount === 0 ? 0 : -amount;
}

/**
 * The two lines that stand between takings less expenses and a period's
 * result, each only when there is something on it: the advances written off
 * (a loss, though no money moves) and the short days brought back in (late
 * takings). The overview, the week and the month add them up the same way.
 */
export function ResultAdjustments({
  writtenOff,
  collectedArrears,
  withChange,
  testIds,
}: {
  writtenOff: number;
  collectedArrears: number;
  withChange: boolean;
  testIds: { readonly writtenOff: string; readonly collectedArrears: string };
}) {
  const t = useTranslations();
  return (
    <>
      {writtenOff > 0 ? (
        <TallyRow
          testId={testIds.writtenOff}
          label={t("dashboard.writtenOff")}
          help={t("dashboard.writtenOffHelp")}
          amount={<Money amount={negated(writtenOff)} bare />}
          withChange={withChange}
        />
      ) : null}
      {collectedArrears > 0 ? (
        <TallyRow
          testId={testIds.collectedArrears}
          label={t("dashboard.collectedArrears")}
          help={t("dashboard.collectedArrearsHelp")}
          amount={<Money amount={collectedArrears} bare />}
          withChange={withChange}
        />
      ) : null}
    </>
  );
}

/**
 * What a period cost, by category, each bar opening the expenses it adds up
 * — the week's and the month's, drawn the same way.
 */
export function ExpenseBars({
  rows,
  hrefOf,
}: {
  rows: readonly { readonly category: ExpenseCategory; readonly total: number }[];
  hrefOf: (category: ExpenseCategory) => Route;
}) {
  const t = useTranslations();
  return (
    <BarList
      colour={SERIES.shortfall}
      emptyLabel={t("common.emptyState")}
      data={rows.map((row) => ({
        key: row.category,
        label: enumLabel(t, "expenseCategory", row.category),
        value: row.total,
        display: <Money amount={row.total} />,
        href: hrefOf(row.category),
      }))}
    />
  );
}
