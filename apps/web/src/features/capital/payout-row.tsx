import { getFormatter, getTranslations } from "next-intl/server";
import type { PayoutRecord } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { joinParts } from "@/components/domain/row-parts";
import { NewRowsItem } from "@/components/ui/load-more";
import { RecordRow } from "@/components/ui/record-row";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { accountName } from "@/lib/names";
import { payoutHref } from "@/lib/routes";

/**
 * One distribution: to whom, when, under which reference, and what went out.
 *
 * Read like an apport: a cancelled one stays in the list, struck through and
 * badged, and the one that replaced it wears the correction badge.
 */
export async function PayoutRow({
  payout,
  anchor,
}: {
  payout: PayoutRecord;
  /** The first row "show all" added: where the browser lands. */
  anchor: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const voided = payout.voidedAt !== null;

  return (
    <>
      {anchor ? <NewRowsItem /> : null}
      <RecordRow
        testId={`payout-${payout.id}`}
        href={payoutHref(payout.id)}
        title={accountName(payout.partner.name, t)}
        meta={joinParts(t("common.separator"), [
          format.dateTime(payout.date, "dayNumeric"),
          payout.reference,
          payout.note,
        ])}
        badge={<CorrectionBadge voidedAt={payout.voidedAt} correctsId={payout.correctsId} />}
        amount={<Money amount={payout.amount} />}
        muted={voided}
      />
    </>
  );
}
