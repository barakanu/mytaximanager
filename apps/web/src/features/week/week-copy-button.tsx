import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { ShareText } from "@/components/ui/share-text";
import { weekStatementText } from "@/lib/statement-text";
import { statementWording } from "@/lib/statement-wording";
import { loadWeek } from "./load-week";

/** The week's report as a message: clipboard or WhatsApp. */
export async function WeekCopyButton({ from, today }: { from: BusinessDay; today: BusinessDay }) {
  const [week, wording, t] = await Promise.all([
    loadWeek(from, today),
    statementWording(),
    getTranslations(),
  ]);
  return (
    <ShareText
      compact
      text={weekStatementText(week, wording)}
      label={t("week.copyReport")}
      copiedLabel={t("common.copied")}
      failedLabel={t("common.copyFailed")}
      selectAndCopyLabel={t("common.selectAndCopy")}
      whatsappLabel={t("common.shareWhatsapp")}
      testId="copy-week"
    />
  );
}
