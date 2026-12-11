import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import type { ExpenseCategory } from "@mtm/domain";
import type { expenseTotalsByCategory, expenseTotalsByMotorcycle } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { BarList } from "@/components/chart/bar-list";
import { SERIES } from "@/components/chart/tokens";
import { Money } from "@/components/domain/money";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/cn";
import { GENERAL_COSTS } from "@/lib/expense-scope";

/**
 * Which breakdown a phone shows.
 *
 * A desk shows both cards side by side; a phone has room for one, and the
 * choice travels in the URL like every other filter, so a link to the
 * breakdown by motorcycle opens on it.
 */
export type Breakdown = "category" | "motorcycle";

/**
 * The period's expenses by category and by motorcycle, each bar narrowing the
 * list to what it counts — a second tap on the one in force lifts it — and
 * each breakdown showing the other dimension within that filter.
 */
export async function ExpenseBreakdowns({
  byCategory,
  byMotorcycle,
  breakdown,
  category,
  motorcycleId,
  withParams,
}: {
  byCategory: Awaited<ReturnType<typeof expenseTotalsByCategory>>;
  byMotorcycle: Awaited<ReturnType<typeof expenseTotalsByMotorcycle>>;
  breakdown: Breakdown;
  category: ExpenseCategory | undefined;
  /** A motorcycle's id, null for the general costs, undefined for no filter. */
  motorcycleId: string | null | undefined;
  /** This screen with some of its parameters changed. */
  withParams: (changes: Record<string, string | undefined>) => Route;
}) {
  // Nothing spent, nothing to break down: a card holding a switch and "nothing
  // to show" stood between the zero above it and the list's own empty state,
  // which is the one that says what to do.
  if (byCategory.length === 0 && byMotorcycle.length === 0) return null;
  const t = await getTranslations();

  // The phone's switch between the two breakdowns, drawn in whichever card is
  // showing; a desk shows both and never sees it.
  const breakdownSwitch = (
    <Segmented
      label={t("expense.breakdown")}
      size="sm"
      className="lg:hidden"
      options={[
        {
          key: "category",
          href: withParams({ breakdown: undefined, through: undefined }),
          label: t("field.category"),
          current: breakdown === "category",
        },
        {
          key: "motorcycle",
          href: withParams({ breakdown: "motorcycle", through: undefined }),
          label: t("motorcycle.one"),
          current: breakdown === "motorcycle",
        },
      ]}
    />
  );

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className={cn(breakdown !== "category" && "hidden lg:flex")} data-testid="by-category">
        <CardHeader
          title={
            <>
              <span className="lg:hidden">{t("expense.breakdown")}</span>
              <span className="hidden lg:inline">{t("expense.byCategory")}</span>
            </>
          }
          action={breakdownSwitch}
        />
        <CardBody>
          <BarList
            colour={SERIES.shortfall}
            emptyLabel={t("common.emptyState")}
            data={byCategory.map((row) => ({
              key: row.category,
              label: enumLabel(t, "expenseCategory", row.category),
              value: row.total,
              display: <Money amount={row.total} />,
              // A second tap on the category in force lifts the filter.
              href: withParams({
                category: row.category === category ? undefined : row.category,
                through: undefined,
              }),
              current: row.category === category,
            }))}
          />
        </CardBody>
      </Card>

      <Card
        className={cn(breakdown !== "motorcycle" && "hidden lg:flex")}
        data-testid="by-motorcycle"
      >
        <CardHeader
          title={
            <>
              <span className="lg:hidden">{t("expense.breakdown")}</span>
              <span className="hidden lg:inline">{t("expense.byMotorcycle")}</span>
            </>
          }
          action={breakdownSwitch}
        />
        <CardBody>
          <BarList
            colour={SERIES.shortfall}
            emptyLabel={t("common.emptyState")}
            data={byMotorcycle.map((row) => ({
              key: row.motorcycleId ?? GENERAL_COSTS,
              label:
                row.number === null
                  ? t("expense.generalCost")
                  : t("motorcycle.label", { number: row.number }),
              value: row.total,
              display: <Money amount={row.total} />,
              href: withParams({
                motorcycle:
                  row.motorcycleId === motorcycleId
                    ? undefined
                    : (row.motorcycleId ?? GENERAL_COSTS),
                through: undefined,
              }),
              current: motorcycleId !== undefined && row.motorcycleId === motorcycleId,
            }))}
          />
        </CardBody>
      </Card>
    </div>
  );
}
