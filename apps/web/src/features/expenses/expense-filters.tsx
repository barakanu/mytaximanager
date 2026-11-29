import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import type { ExpenseCategory } from "@mtm/domain";
import type { expenseTotalsByMotorcycle } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { FilterChip } from "@/components/ui/filter-chip";

/**
 * The filters in force, each a chip that lifts it: a category or a
 * motorcycle chosen from a breakdown's bar, and the search. Nothing is drawn
 * when the list is not narrowed.
 */
export async function ExpenseFilters({
  category,
  motorcycleId,
  q,
  byMotorcycle,
  motorcycles,
  withParams,
}: {
  category: ExpenseCategory | undefined;
  /** A motorcycle's id, null for the general costs, undefined for no filter. */
  motorcycleId: string | null | undefined;
  q: string;
  /** Where the filtered motorcycle's number is read first. */
  byMotorcycle: Awaited<ReturnType<typeof expenseTotalsByMotorcycle>>;
  /** And where it is read when the period holds no expense for it. */
  motorcycles: readonly { readonly id: string; readonly number: number }[];
  /** This screen with some of its parameters changed. */
  withParams: (changes: Record<string, string | undefined>) => Route;
}) {
  if (category === undefined && motorcycleId === undefined && !q) return null;
  const t = await getTranslations();

  const motorcycleName = (id: string | null) => {
    if (id === null) return t("expense.generalCost");
    const number =
      byMotorcycle.find((row) => row.motorcycleId === id)?.number ??
      motorcycles.find((motorcycle) => motorcycle.id === id)?.number;
    return number === undefined ? t("motorcycle.one") : t("motorcycle.label", { number });
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="expense-filters">
      {category ? (
        <FilterChip
          href={withParams({ category: undefined, through: undefined })}
          label={enumLabel(t, "expenseCategory", category)}
          removeLabel={t("common.removeFilter", {
            filter: enumLabel(t, "expenseCategory", category),
          })}
        />
      ) : null}
      {motorcycleId !== undefined ? (
        <FilterChip
          href={withParams({ motorcycle: undefined, through: undefined })}
          label={motorcycleName(motorcycleId)}
          removeLabel={t("common.removeFilter", { filter: motorcycleName(motorcycleId) })}
        />
      ) : null}
      {q ? (
        <FilterChip
          href={withParams({ q: undefined, through: undefined })}
          label={q}
          removeLabel={t("common.removeFilter", { filter: q })}
          testId="search-filter"
        />
      ) : null}
    </div>
  );
}
