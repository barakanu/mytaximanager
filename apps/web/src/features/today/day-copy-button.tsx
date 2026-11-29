import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { accountBalances, expenseTotal, outstandingDebtsByType } from "@mtm/services";
import { ShareText } from "@/components/ui/share-text";
import { dayStatementText } from "@/lib/statement-text";
import { statementWording } from "@/lib/statement-wording";
import { loadDay } from "./load-day";

/**
 * The day's report as a message: copy it, or open WhatsApp with it ready —
 * takings, expenses, cash and open debts, the gesture that used to be a
 * screenshot of a spreadsheet.
 */
export async function DayCopyButton({ day, className }: { day: BusinessDay; className?: string }) {
  const [rows, expenses, balances, owed, t, wording] = await Promise.all([
    loadDay(day),
    expenseTotal(day, day),
    accountBalances(day),
    outstandingDebtsByType(day),
    getTranslations("common"),
    statementWording(),
  ]);
  const text = dayStatementText(
    {
      day,
      rows: rows.map((row) => ({
        number: row.motorcycle.number,
        rider: row.driver ? { name: row.driver.name } : null,
        dailyTarget: row.motorcycle.dailyTarget,
        owed: row.expectation.kind,
        revenue: row.revenue ? { amount: row.revenue.amount, reason: row.revenue.reason } : null,
      })),
      summary: {
        expenses: expenses.total,
        cash: {
          cash: balances.cash,
          maintenanceFund: balances.maintenanceFund,
          total: balances.total,
        },
        debts: {
          supplier: owed.suppliers.total,
          advances: owed.advances.total + owed.arrears.total,
        },
      },
    },
    wording,
  );
  return (
    <ShareText
      text={text}
      label={t("copy")}
      copiedLabel={t("copied")}
      failedLabel={t("copyFailed")}
      selectAndCopyLabel={t("selectAndCopy")}
      whatsappLabel={t("shareWhatsapp")}
      testId="copy-day"
      className={className}
    />
  );
}
