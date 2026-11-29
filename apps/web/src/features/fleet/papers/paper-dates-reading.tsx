import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { formatDay } from "@/lib/day";
import type { PaperDateGap } from "./paper-date-gaps";
import { between } from "@/components/domain/row-parts";

/**
 * The dates a paper covers, or which of them is still missing.
 *
 * Insurance and a licence share this reading: the payment line, when there is
 * one, sits beside it in the glance that owns the paper.
 */
export async function PaperDatesReading({
  issuedOn,
  expiresOn,
  gaps,
  testId,
}: {
  issuedOn: BusinessDay | null;
  expiresOn: BusinessDay | null;
  gaps: readonly PaperDateGap[];
  testId: string;
}) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const complete = issuedOn !== null && expiresOn !== null;

  return (
    <li data-testid={`${testId}-dates`}>
      {complete
        ? t("paper.insuranceDates", {
            from: formatDay(format, issuedOn),
            to: formatDay(format, expiresOn),
          })
        : null}
      {!complete && issuedOn
        ? t("paper.issuedOnDate", { date: formatDay(format, issuedOn) })
        : null}
      {!complete && gaps.includes("start") ? (
        <span data-testid={`${testId}-start-missing`}>{t("paper.insuranceStartMissing")}</span>
      ) : null}
      {!complete && (issuedOn || gaps.includes("start")) && (expiresOn || gaps.includes("end"))
        ? between(t("common.separator"))
        : null}
      {!complete && expiresOn
        ? t("paper.validUntil", { date: formatDay(format, expiresOn) })
        : null}
      {!complete && gaps.includes("end") ? (
        <span data-testid={`${testId}-end-missing`}>{t("paper.insuranceEndMissing")}</span>
      ) : null}
    </li>
  );
}
