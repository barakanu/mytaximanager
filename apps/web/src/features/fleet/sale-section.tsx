import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { type BusinessDay } from "@mtm/domain";
import type { SaleRecord } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { Disclosure } from "@/components/ui/disclosure";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { VoidForm } from "@/features/ledger/record/void-form";
import { VoidedNote } from "@/features/ledger/record/voided-note";
import { voidMotorcycleSaleEntry } from "@/app/actions/fleet";
import { SaleForm } from "./sale-form";
import { saleHref } from "@/lib/routes";
import { reportFormatter } from "@/lib/report-format";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * What a sold motorcycle fetched.
 *
 * The live sale with its correction, the voided ones with their reasons, and —
 * for the manager, while none is live — the form to record the price, already
 * open, under a notice that the capital is short of it. Marking a motorcycle
 * sold and recording its price were two forms with nothing between them, and
 * the second was the one that got forgotten.
 *
 * A partner reading a sold motorcycle with no price sees the notice and
 * nothing else.
 */
export async function SaleSection({
  motorcycleId,
  leftServiceOn,
  today,
  isManager,
  sales,
}: {
  motorcycleId: string;
  leftServiceOn: BusinessDay | null;
  today: BusinessDay;
  isManager: boolean;
  sales: readonly SaleRecord[];
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const locale = await getLocale();
  const { currency } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const live = sales.find((sale) => sale.voidedAt === null) ?? null;
  const voided = sales.filter((sale) => sale.voidedAt !== null);

  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="sale">
      {live === null ? (
        <Notice tone="warning" role="status" testId="sale-price-missing">
          {t("sale.priceMissing")}
        </Notice>
      ) : null}
      {live ? (
        <>
          <TextLink href={saleHref(live.id)} standalone data-testid="sale-live">
            {t("sale.soldFor", {
              amount: money.exact(live.amount),
              date: format.dateTime(live.date, "dayNumeric"),
            })}
          </TextLink>
          {live.note ? <p className="text-ink-faint text-xs">{live.note}</p> : null}
          {isManager ? <VoidForm id={live.id} action={voidMotorcycleSaleEntry} /> : null}
        </>
      ) : isManager ? (
        <Disclosure summary={t("sale.record")} icon="plus" defaultOpen>
          <p className="text-ink-faint mb-3 text-xs">{t("sale.help")}</p>
          <SaleForm motorcycleId={motorcycleId} leftServiceOn={leftServiceOn} today={today} />
        </Disclosure>
      ) : null}
      {voided.map((sale) => (
        <div key={sale.id} className="text-ink-faint">
          <span className="line-through">
            <Money amount={sale.amount} />
          </span>
          {sale.voidedAt ? (
            <VoidedNote
              voidedAt={sale.voidedAt}
              voidedBy={sale.voidedBy}
              reason={sale.voidReason}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}
