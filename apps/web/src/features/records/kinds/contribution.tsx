import { dateToBusinessDay } from "@mtm/domain";
import { currentBusinessDay, getContribution, mayActFor } from "@mtm/services";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { accountName } from "@/lib/names";
import { contributionHref } from "@/lib/routes";
import { ForeignMoney } from "@/components/domain/money";
import { EntityLink } from "@/components/ui/entity-link";
import { Fact } from "@/components/ui/stat";
import { RecordAmount } from "@/features/ledger/record/record-amount";
import { VoidForm } from "@/features/ledger/record/void-form";
import { CorrectContributionForm } from "@/features/ledger/corrections/contribution";
import { voidContributionEntry } from "@/app/actions/capital";
import { recordKind } from "../record-kind";

/** A partner's apport: what arrived, and — sent from abroad — what left and what it cost. */
export const CONTRIBUTION = recordKind({
  titleKey: "contribution.one",
  entity: "Contribution",
  load: getContribution,
  document: { href: contributionHref, lineage: (contribution) => contribution },
  async view(contribution, { user, manager, t }) {
    const [today, { foreignCurrency }] = await Promise.all([
      currentBusinessDay(),
      loadFleetTerms(),
    ]);
    const voided = contribution.voidedAt !== null;
    // A partner documents and corrects their own contribution; only a manager
    // restores anybody's from the history.
    const mayAmend = mayActFor(user, contribution.partner.id);
    const transfer = contribution.transfer;
    const foreign = transfer
      ? { code: transfer.currencyCode, minorUnitExponent: transfer.minorUnitExponent }
      : null;

    return {
      header: {
        kind: "CONTRIBUTION",
        title: accountName(contribution.partner.name, t),
        date: contribution.date,
        back: { href: "/capital", screen: t("nav.capital") },
      },
      voided: contribution.voidedAt
        ? {
            voidedAt: contribution.voidedAt,
            voidedBy: contribution.voidedBy,
            reason: contribution.voidReason,
          }
        : null,
      facts: {
        amount: (
          <RecordAmount
            label={t("contribution.amount")}
            amount={contribution.amount}
            voided={voided}
          />
        ),
        recordedBy: contribution.createdBy,
        children: (
          <>
            <Fact
              label={t("contribution.partner")}
              value={
                <EntityLink
                  entity={{
                    kind: "partner",
                    id: contribution.partner.id,
                    name: contribution.partner.name,
                  }}
                  tone="quiet"
                />
              }
              tone="muted"
            />
            {transfer && foreign ? (
              <>
                <Fact
                  label={t("contribution.foreignAmount", { currency: transfer.currencyCode })}
                  value={<ForeignMoney amount={transfer.amount} currency={foreign} />}
                />
                <Fact
                  label={t("contribution.foreignFees", { currency: transfer.currencyCode })}
                  value={<ForeignMoney amount={transfer.fees} currency={foreign} />}
                />
              </>
            ) : null}
            {contribution.purpose ? (
              <Fact label={t("field.purpose")} value={contribution.purpose} tone="muted" />
            ) : null}
            {contribution.reference ? (
              <Fact
                label={t("contribution.reference")}
                value={contribution.reference}
                tone="muted"
              />
            ) : null}
          </>
        ),
      },
      documents: {
        subject: { contributionId: contribution.id },
        day: dateToBusinessDay(contribution.date),
        initial: contribution.attachments,
        readOnly: !mayAmend,
      },
      corrections:
        !voided && mayAmend ? (
          <>
            <CorrectContributionForm
              id={contribution.id}
              partnerId={contribution.partner.id}
              date={dateToBusinessDay(contribution.date)}
              amount={contribution.amount}
              reference={contribution.reference}
              purpose={contribution.purpose}
              // The currency the correction reads its transfer in is the one
              // the action parses and the service stores: the fleet's peg.
              foreignCurrency={foreignCurrency}
              transfer={transfer ? { amount: transfer.amount, fees: transfer.fees } : null}
              today={today}
            />
            <VoidForm id={contribution.id} action={voidContributionEntry} />
          </>
        ) : null,
      trail: { canRevert: manager },
    };
  },
});
