import { getTranslations } from "next-intl/server";
import { Money } from "@/components/domain/money";
import { Stat } from "@/components/ui/stat";

/**
 * The figure first: what the period cost within the filters, and under it how
 * many expenses that is. Both come from the service, not from the rows on
 * screen.
 *
 * One tile. The count had a tile of its own beside the total — "Dépenses",
 * then "12 dépenses" in the display face — which named the same thing twice
 * and gave a count the weight of a sum.
 */
export async function ExpenseTotals({ total, count }: { total: number; count: number }) {
  const t = await getTranslations();
  return (
    <Stat
      label={t("common.total")}
      value={<Money amount={total} />}
      emphasis
      hint={t("expense.count", { count })}
      data-testid="expenses-total"
    />
  );
}
