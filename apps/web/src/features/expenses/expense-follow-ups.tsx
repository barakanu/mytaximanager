"use client";

import { useLocale, useTranslations } from "next-intl";
import { formatMoney } from "@mtm/domain";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/page";
import { newPaperHref } from "@/lib/routes";
import { useFleetTerms } from "@/lib/use-fleet-terms";
import type { BelowZero, SavedFollowUp } from "./paid-from";

/**
 * What an expense form says beyond its fields: before the save, that the
 * account it is paid from would go below zero; after it, what the expense
 * leads to. Shared by the full form and the day's quick expense, so the two
 * say the same thing in the same words.
 */

/** The account a payment would take below zero, and what it holds: said before the save. */
export function BelowZeroWarning({ warning }: { warning: BelowZero | null }) {
  const t = useTranslations("expense");
  const locale = useLocale();
  const { currency } = useFleetTerms();
  if (!warning) return null;
  return (
    <Notice tone="warning" role="status" testId="below-zero">
      {t("belowZero", {
        account: warning.account,
        balance: formatMoney(warning.balance, currency, locale),
      })}
    </Notice>
  );
}

/**
 * Beside a saved expense's confirmation: the account it took below zero, said
 * again, and the new paper an insurance paid for a motorcycle calls for —
 * offered, not recorded, because a paper needs the expiry date the receipt
 * does not give.
 */
export function SavedExpenseFollowUp({ followUp }: { followUp: SavedFollowUp | null }) {
  const t = useTranslations("expense");
  if (!followUp) return null;
  const paper = followUp.insurancePaper;
  return (
    <div className="flex flex-col items-start gap-2" data-testid="expense-follow-up">
      {followUp.belowZero ? (
        <Notice tone="warning" role="status" testId="below-zero-saved">
          {t("belowZeroSaved", { account: followUp.belowZero.account })}
        </Notice>
      ) : null}
      {paper ? (
        <ButtonLink
          href={newPaperHref(paper.motorcycleId, "INSURANCE", paper.issuedOn)}
          icon="file"
          data-testid="record-insurance-paper"
        >
          {t("recordInsurancePaper", { number: paper.number })}
        </ButtonLink>
      ) : null}
    </div>
  );
}
