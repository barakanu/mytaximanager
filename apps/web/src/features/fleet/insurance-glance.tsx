import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { ExpenseCategory, currentPapers, dateToBusinessDay } from "@mtm/domain";
import { listExpenses, listPapers } from "@mtm/services";
import { TextLink } from "@/components/ui/text-link";
import { SectionHeader } from "@/components/ui/page";
import { formatDay } from "@/lib/day";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { reportFormatter } from "@/lib/report-format";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { hrefWith, newPaperHref, papersHref } from "@/lib/routes";
import { insuranceGaps } from "./insurance-gaps";
import { PaperDatesReading } from "./papers/paper-dates-reading";

/**
 * One motorcycle's insurance, dates and payment together.
 *
 * The paper and the expense stay two records. This is the reading that puts
 * them on one line, and says which of the start, the end or the payment is
 * still missing, with the form that records that one thing.
 */
export async function InsuranceGlance({
  motorcycleId,
  canManage,
}: {
  motorcycleId: string;
  canManage: boolean;
}) {
  const [t, format, locale, papers, expenses, { currency }] = await Promise.all([
    getTranslations(),
    getFormatter(),
    getLocale(),
    listPapers(motorcycleId, MOST_ROWS),
    listExpenses({ motorcycleId, category: ExpenseCategory.INSURANCE, limit: 20 }),
    loadFleetTerms(),
  ]);
  const money = reportFormatter({ locale, currency, format, t });
  const paper = currentPapers(papers).get("INSURANCE") ?? null;
  const paid = expenses.length > 0;
  const gaps = insuranceGaps(
    paper ? { issuedOn: paper.issuedOn, expiresOn: paper.expiresOn } : null,
    paid,
  );
  const paymentDay = expenses[0] ? dateToBusinessDay(expenses[0].date) : null;
  const datesHref =
    paper === null
      ? paymentDay
        ? newPaperHref(motorcycleId, "INSURANCE", paymentDay)
        : hrefWith(papersHref(motorcycleId), { kind: "INSURANCE" })
      : papersHref(motorcycleId);
  const paymentHref = hrefWith("/expenses/new", {
    motorcycle: motorcycleId,
    category: "INSURANCE",
    ...(paper?.issuedOn ? { day: paper.issuedOn } : {}),
  });
  const dateGaps = gaps.filter((gap): gap is "start" | "end" => gap !== "payment");

  return (
    <section className="flex flex-col gap-3" data-testid="insurance-glance">
      <SectionHeader level={2} title={t("paper.insuranceGlance")} />
      <ul className="text-ink flex flex-col gap-1 text-sm">
        <PaperDatesReading
          issuedOn={paper?.issuedOn ?? null}
          expiresOn={paper?.expiresOn ?? null}
          gaps={dateGaps}
          testId="insurance"
        />
        {paid ? (
          expenses.map((expense) => (
            <li key={expense.id} data-testid="insurance-payment">
              {t("paper.insurancePaid", {
                amount: money.exact(expense.amount),
                day: formatDay(format, dateToBusinessDay(expense.date)),
              })}
            </li>
          ))
        ) : (
          <li data-testid="insurance-payment-missing">{t("paper.insurancePaymentMissing")}</li>
        )}
      </ul>
      {canManage && (gaps.includes("start") || gaps.includes("end")) ? (
        <TextLink href={datesHref} standalone data-testid="insurance-record-dates">
          {t("paper.recordDates")}
        </TextLink>
      ) : null}
      {canManage && gaps.includes("payment") ? (
        <TextLink href={paymentHref} standalone data-testid="insurance-record-payment">
          {t("paper.recordPayment")}
        </TextLink>
      ) : null}
    </section>
  );
}
