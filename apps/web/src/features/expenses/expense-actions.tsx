import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { ButtonLink } from "@/components/ui/button";
import { ExportMenu } from "@/features/reporting/export-links";

/**
 * The expenses' header actions: recording one, for the manager, and the
 * export of what the screen shows. The file is taken a few times a year; the
 * button that records a cost is tapped every day. One is a button, the other
 * folds.
 */
export async function ExpenseActions({
  isManager,
  from,
  to,
  filters,
}: {
  isManager: boolean;
  from: BusinessDay;
  to: BusinessDay;
  /** The filters in force, which the export follows. */
  filters: Record<string, string>;
}) {
  const t = await getTranslations();
  return (
    <>
      {isManager ? (
        <ButtonLink href="/expenses/new" variant="primary" icon="plus" data-testid="new-expense">
          {t("expense.newTitle")}
        </ButtonLink>
      ) : null}
      <ExportMenu datasets={["expenses"]} from={from} to={to} filters={filters} />
    </>
  );
}
