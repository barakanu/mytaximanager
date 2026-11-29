import { dateToBusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import {
  currentBusinessDay,
  getRevenue,
  ledgerLinesOf,
  repaymentCollectedWith,
  takingsReceipt,
} from "@mtm/services";
import { debtPartyLabel } from "@/lib/names";
import { dayHref, debtHref, expenseHref, repaymentHref, revenueHref } from "@/lib/routes";
import { Badge } from "@/components/ui/badge";
import { EntityLink } from "@/components/ui/entity-link";
import { TextLink } from "@/components/ui/text-link";
import { Fact } from "@/components/ui/stat";
import { Money } from "@/components/domain/money";
import { RecordAmount } from "@/features/ledger/record/record-amount";
import { VoidForm } from "@/features/ledger/record/void-form";
import { CorrectRevenueForm } from "@/features/ledger/corrections/revenue";
import { voidRevenueEntry } from "@/app/actions/revenues";
import { recordKind } from "../record-kind";
import { between } from "@/components/domain/row-parts";
import { textLinkClass } from "@/components/ui/text-link";
import { Icon } from "@/components/ui/icon";
import { takingsReceiptText } from "@/lib/driver-text";
import { driverWording } from "@/lib/statement-wording";
import { whatsappChatHref, whatsappShareHref } from "@/lib/whatsapp";

/**
 * A day's takings for one motorcycle: against its target, why it fell short,
 * the advance collected with them, and — in the trail — how it split between
 * the cash box and the fund.
 */
export const REVENUE = recordKind({
  titleKey: "ledgerKind.REVENUE",
  entity: "Revenue",
  load: getRevenue,
  document: { href: revenueHref, lineage: (revenue) => revenue },
  async view(revenue, { manager, t, user }) {
    const [lines, today, retention, receipt, wording] = await Promise.all([
      ledgerLinesOf({ revenueId: revenue.id }),
      currentBusinessDay(),
      repaymentCollectedWith(revenue),
      takingsReceipt(user, revenue.id),
      driverWording(),
    ]);
    // The driver's copy of the day, sent to their own number when one is on file.
    const receiptText = receipt ? takingsReceiptText(receipt, wording) : null;
    const day = dateToBusinessDay(revenue.date);
    const voided = revenue.voidedAt !== null;
    return {
      header: {
        kind: "REVENUE",
        title: t("motorcycle.label", { number: revenue.motorcycle.number }),
        date: revenue.date,
        // Back to the day the takings belong to, not to the screen in general.
        back: { href: dayHref(day), screen: t("nav.today") },
      },
      voided: revenue.voidedAt
        ? { voidedAt: revenue.voidedAt, voidedBy: revenue.voidedBy, reason: revenue.voidReason }
        : null,
      facts: {
        amount: <RecordAmount label={t("field.amount")} amount={revenue.amount} voided={voided} />,
        aside: revenue.reason ? (
          <Badge tone="warning" className="self-start">
            {enumLabel(t, "shortfallReason", revenue.reason)}
          </Badge>
        ) : null,
        recordedBy: revenue.createdBy,
        children: (
          <>
            <Fact
              label={t("motorcycle.one")}
              value={
                <EntityLink
                  entity={{
                    kind: "motorcycle",
                    id: revenue.motorcycle.id,
                    number: revenue.motorcycle.number,
                  }}
                  tone="quiet"
                />
              }
              tone="muted"
            />
            {revenue.driver ? (
              <Fact
                label={t("driver.one")}
                value={
                  <EntityLink
                    entity={{ kind: "driver", id: revenue.driver.id, name: revenue.driver.name }}
                    tone="quiet"
                  />
                }
                tone="muted"
              />
            ) : null}
            {receipt && receiptText ? (
              <Fact
                label={t("driver.receiptLabel")}
                value={
                  <a
                    href={
                      receipt.phone
                        ? whatsappChatHref(receipt.phone, receiptText)
                        : whatsappShareHref(receiptText)
                    }
                    target="_blank"
                    rel="noreferrer"
                    className={textLinkClass({ standalone: true })}
                    data-testid="send-receipt"
                  >
                    <Icon name="phone" size="1.05em" />
                    {t("driver.receiptSend")}
                  </a>
                }
                tone="muted"
              />
            ) : null}
            <Fact
              label={t("today.ofDayTarget")}
              value={<Money amount={revenue.target} />}
              tone="muted"
            />
            <Fact
              label={t("field.status")}
              value={enumLabel(t, "revenueType", revenue.type)}
              tone="muted"
            />
            {/* The part of the money handed over that paid an advance back:
                its own record, and the advance it went to. */}
            {retention ? (
              <Fact
                label={t("retention.amount")}
                value={
                  <span data-testid="retention-collected">
                    <TextLink
                      href={repaymentHref(retention.id)}
                      tone="quiet"
                      data-testid="retention-repayment-link"
                    >
                      <Money amount={retention.amount} />
                    </TextLink>
                    {between(t("common.separator"))}
                    <EntityLink
                      entity={{
                        kind: "debt",
                        id: retention.debt.id,
                        label: t("retention.advanceOf", {
                          name: debtPartyLabel(retention.debt, t),
                        }),
                      }}
                      tone="quiet"
                    />
                  </span>
                }
                tone="muted"
              />
            ) : null}
            {revenue.arrearsDebt ? (
              <Fact
                label={t("debtType.DRIVER_ARREARS")}
                value={
                  <TextLink
                    href={debtHref(revenue.arrearsDebt.id)}
                    tone="quiet"
                    data-testid="revenue-arrears"
                  >
                    <Money amount={revenue.arrearsDebt.initialAmount} />
                  </TextLink>
                }
                tone="muted"
              />
            ) : null}
            {revenue.takingsCost ? (
              <Fact
                label={t("takingsCost.amount")}
                value={
                  <span data-testid="takings-cost-on-day">
                    <TextLink
                      href={expenseHref(revenue.takingsCost.id)}
                      tone="quiet"
                      data-testid="takings-cost-expense"
                    >
                      <Money amount={revenue.takingsCost.amount} />
                    </TextLink>
                    {between(t("common.separator"))}
                    {enumLabel(t, "expenseCategory", revenue.takingsCost.category)}
                    {revenue.takingsCost.description
                      ? `${between(t("common.separator"))}${revenue.takingsCost.description}`
                      : null}
                  </span>
                }
                tone="muted"
              />
            ) : null}
            {revenue.note ? (
              <Fact
                label={t("field.note")}
                value={revenue.note}
                tone="muted"
                className="sm:col-span-2"
              />
            ) : null}
          </>
        ),
      },
      documents: {
        subject: { revenueId: revenue.id },
        day,
        initial: revenue.attachments,
        readOnly: !manager,
      },
      corrections:
        !voided && manager ? (
          <>
            <CorrectRevenueForm
              id={revenue.id}
              motorcycleId={revenue.motorcycle.id}
              date={day}
              amount={revenue.amount}
              reason={revenue.reason}
              note={revenue.note}
              dailyTarget={revenue.target}
              today={today}
              canOwe={revenue.driver !== null && retention === null}
              initiallyOwed={revenue.arrearsDebt !== null}
              takingsCost={
                revenue.takingsCost && revenue.takingsCost.voidedAt === null
                  ? {
                      amount: revenue.takingsCost.amount,
                      category: revenue.takingsCost.category,
                      description: revenue.takingsCost.description,
                    }
                  : null
              }
            />
            <VoidForm id={revenue.id} action={voidRevenueEntry} />
          </>
        ) : null,
      trail: { lines, canRevert: manager },
    };
  },
});
