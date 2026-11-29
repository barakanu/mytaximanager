import { dateToBusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { currentBusinessDay, getPayout } from "@mtm/services";
import { accountName } from "@/lib/names";
import { payoutHref } from "@/lib/routes";
import { EntityLink } from "@/components/ui/entity-link";
import { Fact } from "@/components/ui/stat";
import { RecordAmount } from "@/features/ledger/record/record-amount";
import { VoidForm } from "@/features/ledger/record/void-form";
import { CorrectPayoutForm } from "@/features/ledger/corrections/payout";
import { voidPayoutEntry } from "@/app/actions/capital";
import { recordKind } from "../record-kind";

/** A distribution to a partner: what left, and from which account. */
export const PAYOUT = recordKind({
  titleKey: "payout.one",
  entity: "Payout",
  load: getPayout,
  document: { href: payoutHref, lineage: (payout) => payout },
  async view(payout, { manager, t }) {
    const today = await currentBusinessDay();
    const voided = payout.voidedAt !== null;
    return {
      header: {
        kind: "PAYOUT",
        title: accountName(payout.partner.name, t),
        date: payout.date,
        back: { href: "/capital", screen: t("nav.capital") },
      },
      voided: payout.voidedAt
        ? { voidedAt: payout.voidedAt, voidedBy: payout.voidedBy, reason: payout.voidReason }
        : null,
      facts: {
        amount: (
          <RecordAmount
            label={t("payout.amount")}
            amount={payout.amount}
            direction="out"
            voided={voided}
          />
        ),
        recordedBy: payout.createdBy,
        children: (
          <>
            <Fact
              label={t("payout.partner")}
              value={
                <EntityLink
                  entity={{ kind: "partner", id: payout.partner.id, name: payout.partner.name }}
                  tone="quiet"
                />
              }
              tone="muted"
            />
            <Fact
              label={t("payout.paidFrom")}
              value={enumLabel(t, "account", payout.account)}
              tone="muted"
            />
            {payout.reference ? (
              <Fact label={t("payout.reference")} value={payout.reference} tone="muted" />
            ) : null}
            {payout.note ? (
              <Fact
                label={t("field.note")}
                value={payout.note}
                tone="muted"
                className="sm:col-span-2"
              />
            ) : null}
          </>
        ),
      },
      corrections:
        !voided && manager ? (
          <>
            <CorrectPayoutForm
              id={payout.id}
              partnerId={payout.partner.id}
              date={dateToBusinessDay(payout.date)}
              amount={payout.amount}
              account={payout.account}
              reference={payout.reference}
              note={payout.note}
              today={today}
            />
            <VoidForm id={payout.id} action={voidPayoutEntry} />
          </>
        ) : null,
      trail: { canRevert: manager },
    };
  },
});
