import { dateToBusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { currentBusinessDay, getSale } from "@mtm/services";
import { saleHref } from "@/lib/routes";
import { EntityLink } from "@/components/ui/entity-link";
import { Fact } from "@/components/ui/stat";
import { RecordAmount } from "@/features/ledger/record/record-amount";
import { VoidForm } from "@/features/ledger/record/void-form";
import { CorrectSaleForm } from "@/features/ledger/corrections/sale";
import { voidMotorcycleSaleEntry } from "@/app/actions/fleet";
import { recordKind } from "../record-kind";

/** What a motorcycle that left the fleet fetched, and where the money went. */
export const SALE = recordKind({
  titleKey: "sale.one",
  entity: "Sale",
  load: getSale,
  document: { href: saleHref, lineage: (sale) => sale },
  async view(sale, { manager, t }) {
    const today = await currentBusinessDay();
    const voided = sale.voidedAt !== null;
    return {
      header: {
        kind: "SALE",
        title: t("motorcycle.label", { number: sale.motorcycle.number }),
        date: sale.date,
        back: { href: "/fleet", screen: t("nav.fleet") },
      },
      voided: sale.voidedAt
        ? { voidedAt: sale.voidedAt, voidedBy: sale.voidedBy, reason: sale.voidReason }
        : null,
      facts: {
        amount: <RecordAmount label={t("sale.amount")} amount={sale.amount} voided={voided} />,
        recordedBy: sale.createdBy,
        children: (
          <>
            <Fact
              label={t("motorcycle.one")}
              value={
                <EntityLink
                  entity={{
                    kind: "motorcycle",
                    id: sale.motorcycle.id,
                    number: sale.motorcycle.number,
                  }}
                  tone="quiet"
                />
              }
              tone="muted"
            />
            <Fact
              label={t("sale.account")}
              value={enumLabel(t, "account", sale.account)}
              tone="muted"
            />
            {sale.note ? <Fact label={t("field.note")} value={sale.note} tone="muted" /> : null}
          </>
        ),
      },
      corrections:
        !voided && manager ? (
          <>
            <CorrectSaleForm
              id={sale.id}
              motorcycleId={sale.motorcycle.id}
              date={dateToBusinessDay(sale.date)}
              amount={sale.amount}
              account={sale.account}
              note={sale.note}
              today={today}
            />
            <VoidForm id={sale.id} action={voidMotorcycleSaleEntry} />
          </>
        ) : null,
      trail: { canRevert: manager },
    };
  },
});
