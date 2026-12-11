import { getFormatter, getTranslations } from "next-intl/server";
import type { ExpenseRecord } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { joinParts } from "@/components/domain/row-parts";
import { RecordRow } from "@/components/ui/record-row";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { expenseHref } from "@/lib/routes";

/**
 * One expense: what it was, when, under which category, for which motorcycle
 * and from whom — and what it cost. The row opens the expense's page, where a
 * receipt is attached and a correction or a void is made; a cancelled one
 * stays in the list, struck through, beside the one that replaced it.
 *
 * The list and the new expense's page draw the same row, so the expense just
 * saved under the form reads as it will in the list.
 */
export async function ExpenseRow({ expense, testId }: { expense: ExpenseRecord; testId?: string }) {
  const t = await getTranslations();
  const format = await getFormatter();
  return (
    <RecordRow
      href={expenseHref(expense.id)}
      testId={testId}
      title={expense.description}
      meta={joinParts(t("common.separator"), [
        format.dateTime(expense.date, "dayNumeric"),
        enumLabel(t, "expenseCategory", expense.category),
        expense.motorcycle ? t("motorcycle.label", { number: expense.motorcycle.number }) : null,
        expense.debt ? t("expense.onCredit") : null,
        expense.supplier,
      ])}
      amount={<Money amount={expense.amount} />}
      badge={<CorrectionBadge voidedAt={expense.voidedAt} correctsId={expense.correctsId} />}
      muted={expense.voidedAt !== null}
    />
  );
}
