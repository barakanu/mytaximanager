import { getFormatter, getTranslations } from "next-intl/server";
import type { ContributionRecord } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { joinParts } from "@/components/domain/row-parts";
import { NewRowsItem } from "@/components/ui/load-more";
import { RecordRow } from "@/components/ui/record-row";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { accountName } from "@/lib/names";
import { contributionHref } from "@/lib/routes";

/**
 * One apport: who, when, what it was for, and what arrived.
 *
 * A cancelled one stays in the list, struck through and badged; why, and by
 * whom, is read on its page along with its documents and its history. The
 * one that replaced it wears the correction badge, so the pair reads as one.
 */
export async function ContributionRow({
  contribution,
  anchor,
}: {
  contribution: ContributionRecord;
  /** The first row "show all" added: where the browser lands. */
  anchor: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const voided = contribution.voidedAt !== null;

  return (
    <>
      {anchor ? <NewRowsItem /> : null}
      <RecordRow
        testId={`contribution-${contribution.id}`}
        href={contributionHref(contribution.id)}
        title={accountName(contribution.partner.name, t)}
        meta={joinParts(t("common.separator"), [
          format.dateTime(contribution.date, "dayNumeric"),
          contribution.reference,
          contribution.purpose,
        ])}
        badge={
          <CorrectionBadge voidedAt={contribution.voidedAt} correctsId={contribution.correctsId} />
        }
        amount={<Money amount={contribution.amount} />}
        muted={voided}
      />
    </>
  );
}
