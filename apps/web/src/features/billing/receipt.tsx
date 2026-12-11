import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  type InvoiceClause,
  PaymentStatus,
  formatMoney,
  invoiceClauses,
  invoiceTotals,
  isSiret,
  type PaymentMethod,
  type SubscriptionPlan,
} from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Card, CardBody } from "@/components/ui/card";
import { Fact, FactList } from "@/components/ui/stat";
import { Notice } from "@/components/ui/page";
import { PrintButton } from "@/components/ui/print-button";
import type { InvoiceIssuer } from "@mtm/domain";

export type { InvoiceIssuer };

export interface ReceiptFacts {
  readonly receiptNumber: string | null;
  readonly creditNoteNumber?: string | null;
  readonly status: PaymentStatus;
  readonly fleetName: string;
  readonly fleetReference: string;
  readonly contactPhone?: string | null;
  readonly billingAddress?: string | null;
  readonly amount: number;
  readonly currencyCode: string;
  readonly months: number;
  readonly plan: SubscriptionPlan;
  readonly method: PaymentMethod;
  readonly paidOn: Date;
  readonly payerReference: string | null;
  readonly coversFrom: Date | null;
  readonly coversThrough: Date | null;
  readonly decidedAt: Date | null;
  readonly updatedAt?: Date | null;
  readonly note: string | null;
}

/**
 * A paid subscription invoice: seller, buyer, line, totals, payment stamp and
 * the mentions the seller's profile calls for (`invoiceClauses`) — the French
 * ones for a seller that names itself French, neutral ones for any other.
 * Printed from the browser; a voided one says so above everything.
 */
export function Receipt({ receipt, issuer }: { receipt: ReceiptFacts; issuer: InvoiceIssuer }) {
  const t = useTranslations();
  const billing = useTranslations("billing");
  const format = useFormatter();
  const locale = useLocale();
  const currency = { code: receipt.currencyCode, minorUnitExponent: 0 as const };
  const money = (amount: number) => formatMoney(amount, currency, locale);
  const totals = invoiceTotals(receipt.amount, issuer.vatRegime, issuer.vatRatePercent);
  const paid =
    receipt.status === PaymentStatus.CONFIRMED || receipt.status === PaymentStatus.VOIDED;
  const lineLabel = `${enumLabel(t, "subscriptionPlan", receipt.plan)} — ${billing("monthsOption", { months: receipt.months })}`;
  const clauseText = (clause: InvoiceClause): string => {
    switch (clause.kind) {
      case "frenchVatFranchise":
        return billing("invoiceVatFranchise");
      case "frenchVatExport":
        return billing("invoiceVatExport");
      case "frenchVatStandard":
        return billing("invoiceVatStandard");
      case "noEarlyPaymentDiscount":
        return billing("invoiceNoDiscount");
      case "latePaymentPenalties":
        return billing("invoiceLatePenalties", { points: clause.points });
      case "recoveryFee":
        return billing("invoiceRecoveryFee", { fee: clause.euros });
      case "noVatCharged":
        return billing("invoiceNoVat");
      case "vatAtRateShown":
        return billing("invoiceVatShown");
    }
  };

  return (
    <div className="flex flex-col gap-6" data-testid="receipt">
      {receipt.status === PaymentStatus.VOIDED ? (
        <Notice tone="warning">{billing("receiptVoided", { note: receipt.note ?? "" })}</Notice>
      ) : null}
      <Card>
        <CardBody className="flex flex-col gap-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-ink font-semibold tracking-wide uppercase">
                {receipt.status === PaymentStatus.VOIDED
                  ? billing("creditNoteTitle")
                  : paid
                    ? billing("invoicePaidTitle")
                    : billing("receiptTitle")}
              </p>
              {receipt.status === PaymentStatus.CONFIRMED ? (
                <p className="text-positive mt-1 text-sm font-semibold">
                  {billing("invoicePaidStamp", {
                    date: format.dateTime(receipt.paidOn, "dayLong"),
                    method: enumLabel(t, "paymentMethod", receipt.method),
                  })}
                </p>
              ) : null}
              {receipt.status === PaymentStatus.VOIDED && receipt.creditNoteNumber ? (
                <p className="text-ink-muted mt-1 text-sm">
                  {billing("creditNoteStamp", {
                    number: receipt.creditNoteNumber,
                    invoice: receipt.receiptNumber ?? "",
                    date: format.dateTime(receipt.updatedAt ?? receipt.paidOn, "dayLong"),
                  })}
                </p>
              ) : null}
            </div>
            <div className="text-right">
              {receipt.status === PaymentStatus.VOIDED && receipt.creditNoteNumber ? (
                <>
                  <p className="text-ink-faint text-sm">{billing("creditNoteNumber")}</p>
                  <p className="text-ink font-semibold tabular-nums">{receipt.creditNoteNumber}</p>
                  {receipt.receiptNumber ? (
                    <p className="text-ink-muted mt-1 text-sm">
                      {billing("creditNoteForInvoice", { number: receipt.receiptNumber })}
                    </p>
                  ) : null}
                </>
              ) : (
                <>
                  <p className="text-ink-faint text-sm">{billing("receiptNumber")}</p>
                  <p className="text-ink font-semibold tabular-nums">{receipt.receiptNumber}</p>
                </>
              )}
              {receipt.decidedAt ? (
                <p className="text-ink-muted mt-1 text-sm">
                  {billing("invoiceIssuedOn", {
                    date: format.dateTime(receipt.decidedAt, "dayLong"),
                  })}
                </p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <div>
              <p className="text-ink-faint text-sm">{billing("invoiceSeller")}</p>
              <p className="text-ink font-semibold">{issuer.name ?? t("app.name")}</p>
              {issuer.form ? <p className="text-ink-muted text-sm">{issuer.form}</p> : null}
              {issuer.address ? (
                <p className="text-ink-muted text-sm whitespace-pre-line">{issuer.address}</p>
              ) : null}
              {issuer.siret ? (
                <p className="text-ink-muted text-sm">
                  {isSiret(issuer.siret)
                    ? billing("invoiceSiret", { value: issuer.siret })
                    : billing("invoiceRegistration", { value: issuer.siret })}
                </p>
              ) : null}
              {issuer.rcs ? <p className="text-ink-muted text-sm">{issuer.rcs}</p> : null}
              {issuer.vatNumber ? (
                <p className="text-ink-muted text-sm">
                  {billing("invoiceVatNumber", { value: issuer.vatNumber })}
                </p>
              ) : null}
              {issuer.email ? <p className="text-ink-muted text-sm">{issuer.email}</p> : null}
            </div>
            <div>
              <p className="text-ink-faint text-sm">{billing("invoiceBuyer")}</p>
              <p className="text-ink font-semibold">{receipt.fleetName}</p>
              <p className="text-ink-muted text-sm">
                {billing("invoiceBuyerReference", { reference: receipt.fleetReference })}
              </p>
              {receipt.billingAddress ? (
                <p className="text-ink-muted text-sm whitespace-pre-line">
                  {receipt.billingAddress}
                </p>
              ) : null}
              {receipt.contactPhone ? (
                <p className="text-ink-muted text-sm">{receipt.contactPhone}</p>
              ) : null}
            </div>
          </div>

          {receipt.status === PaymentStatus.VOIDED && receipt.creditNoteNumber ? (
            <Notice tone="warning">
              {billing("creditNoteStamp", {
                number: receipt.creditNoteNumber,
                invoice: receipt.receiptNumber ?? "",
                date: format.dateTime(
                  receipt.updatedAt ?? receipt.decidedAt ?? receipt.paidOn,
                  "dayLong",
                ),
              })}
            </Notice>
          ) : null}

          <div className="border-hairline rounded-panel overflow-x-auto border">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <thead className="text-ink-faint">
                <tr className="border-hairline border-b">
                  <th className="px-3 py-2 font-medium">{billing("invoiceLine")}</th>
                  <th className="px-3 py-2 text-right font-medium">{billing("invoiceQty")}</th>
                  <th className="px-3 py-2 text-right font-medium">{billing("invoiceUnitNet")}</th>
                  <th className="px-3 py-2 text-right font-medium">{billing("invoiceVatRate")}</th>
                  <th className="px-3 py-2 text-right font-medium">{billing("invoiceLineNet")}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="text-ink px-3 py-3">
                    <p className="font-medium">{lineLabel}</p>
                    {receipt.coversFrom && receipt.coversThrough ? (
                      <p className="text-ink-muted mt-1">
                        {billing("covers", {
                          from: format.dateTime(receipt.coversFrom, "dayLong"),
                          through: format.dateTime(receipt.coversThrough, "dayLong"),
                        })}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {billing("invoiceQtyValue", { qty: 1 })}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(totals.net)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {billing("invoiceVatPercent", { rate: totals.ratePercent })}
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">
                    {money(totals.net)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="ml-auto flex w-full max-w-xs flex-col gap-1 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-ink-muted">{billing("invoiceTotalNet")}</span>
              <span className="tabular-nums">{money(totals.net)}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-ink-muted">
                {billing("invoiceTotalVat", { rate: totals.ratePercent })}
              </span>
              <span className="tabular-nums">{money(totals.tax)}</span>
            </div>
            <div className="flex justify-between gap-4 border-t pt-2 text-base font-semibold">
              <span>{billing("invoiceTotalGross")}</span>
              <span className="tabular-nums">{money(totals.gross)}</span>
            </div>
          </div>

          <FactList>
            <Fact label={billing("invoiceDue")} value={billing("invoiceDueOnReceipt")} />
            <Fact label={billing("method")} value={enumLabel(t, "paymentMethod", receipt.method)} />
            <Fact label={billing("paidOn")} value={format.dateTime(receipt.paidOn, "dayLong")} />
            {receipt.payerReference ? (
              <Fact label={billing("payerReference")} value={receipt.payerReference} />
            ) : null}
          </FactList>

          <div
            className="text-ink-muted flex flex-col gap-1 text-xs leading-relaxed"
            data-testid="invoice-mentions"
          >
            {invoiceClauses(issuer).map((clause) => (
              <p key={clause.kind}>{clauseText(clause)}</p>
            ))}
          </div>
        </CardBody>
      </Card>
      <div>
        <PrintButton label={billing("printReceipt")} testId="print-receipt" />
      </div>
    </div>
  );
}
