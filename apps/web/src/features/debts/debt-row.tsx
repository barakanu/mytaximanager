import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import type { StandingDebt } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { Joined } from "@/components/domain/row-parts";
import { RecordRow } from "@/components/ui/record-row";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { debtPartyLabel } from "@/lib/names";
import { debtHref } from "@/lib/routes";
import { DebtStateBadge } from "./debt-state-badge";

/**
 * One open debt: who it is with, when it falls due, and what is still owed.
 *
 * The badge is drawn only when it says something a reader has to act on —
 * late, or due within the week; a countdown of thirty-eight days on every row
 * left the party's name three words wide on a phone. Even then a phone has no
 * room for it beside an exact balance, so there it takes a line of its own
 * under the date; on a desk it sits beside the amount as every badge does. It
 * opened the second line once, with the date after it: the words that were
 * left a third of the row broke one syllable to a line.
 *
 * Exact, never rounded: what is still owed is the figure the next payment is
 * counted against.
 */
export async function DebtRow({
  debt,
  day,
  flagged,
}: {
  debt: StandingDebt;
  day: BusinessDay;
  /** Whether the state badge is worth the room it takes. */
  flagged: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  // The date held to its label: at a phone's width the line broke after
  // "Échéance :" and left the date alone under it.
  const meta = (
    <Joined
      parts={[
        enumLabel(t, "debtType", debt.type),
        <span key="date" className="whitespace-nowrap">
          {debt.dueOn
            ? t("debt.dueOnDate", { date: format.dateTime(debt.dueOn, "dayNumeric") })
            : t("debt.contractedOnDate", {
                date: format.dateTime(debt.contractedOn, "dayNumeric"),
              })}
        </span>,
      ]}
    />
  );
  // A debt that replaced a corrected one says so beside its state; the slot
  // is drawn only when either has something to say.
  const corrected = debt.correctsId !== null;

  return (
    <RecordRow
      testId={`debt-${debt.id}`}
      href={debtHref(debt.id)}
      title={debtPartyLabel(debt, t)}
      meta={meta}
      badge={
        flagged || corrected ? (
          <span className="flex flex-wrap items-center gap-2">
            <CorrectionBadge correctsId={debt.correctsId} />
            {flagged ? <DebtStateBadge debt={debt} day={day} /> : null}
          </span>
        ) : null
      }
      stackBadge
      amount={<Money amount={debt.outstanding} />}
    />
  );
}
