import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { ShareText } from "@/components/ui/share-text";
import { monthStatementText } from "@/lib/statement-text";
import { statementWording } from "@/lib/statement-wording";
import { loadStatement } from "./load-statement";

/** The month's statement as a message: clipboard or WhatsApp. */
export async function StatementCopyButton({
  month,
  today,
}: {
  month: BusinessDay;
  today: BusinessDay;
}) {
  const [statement, wording, t] = await Promise.all([
    loadStatement(month, today),
    statementWording(),
    getTranslations(),
  ]);
  return (
    <ShareText
      compact
      text={monthStatementText(statement, wording)}
      label={t("statement.copyStatement")}
      copiedLabel={t("common.copied")}
      failedLabel={t("common.copyFailed")}
      selectAndCopyLabel={t("common.selectAndCopy")}
      whatsappLabel={t("common.shareWhatsapp")}
      testId="copy-statement"
    />
  );
}
