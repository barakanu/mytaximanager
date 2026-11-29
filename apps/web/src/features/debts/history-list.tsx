import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import type { DebtRecord, debtHistory } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { joinParts } from "@/components/domain/row-parts";
import { ButtonLink } from "@/components/ui/button";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { accountName, debtPartyLabel } from "@/lib/names";
import { debtHref } from "@/lib/routes";
import { voidedWording } from "@/features/ledger/record/voided-note";
import { DebtStateBadge } from "./debt-state-badge";

/**
 * Settled, cancelled or written-off debts, one line each.
 *
 * Who it was with, what kind it was, its state, and — for a cancelled or a
 * written-off one — why and by whom, so a correction or a loss stays
 * explicable from the list. Everything else is on the debt's own page, which
 * the row opens.
 */
async function HistoryList({ debts, day }: { debts: readonly DebtRecord[]; day: BusinessDay }) {
  const t = await getTranslations();
  const format = await getFormatter();
  const separator = t("common.separator");
  return (
    <RecordList>
      {debts.map((debt) => {
        const voided = debt.voidedAt !== null;
        const meta = joinParts(separator, [
          enumLabel(t, "debtType", debt.type),
          voided && debt.voidedAt
            ? voidedWording(t, format.dateTime(debt.voidedAt, "instantNumeric"), debt.voidedBy)
            : debt.writtenOffAt
              ? t("debt.writtenOffOnBy", {
                  date: format.dateTime(debt.writtenOffAt, "instantNumeric"),
                  name: debt.writtenOffBy
                    ? accountName(debt.writtenOffBy.name, t)
                    : t("history.system"),
                })
              : t("debt.contractedOnDate", {
                  date: format.dateTime(debt.contractedOn, "dayNumeric"),
                }),
          voided && debt.voidReason
            ? t("correction.voidedBecause", { reason: debt.voidReason })
            : null,
          !voided && debt.writeOffReason
            ? t("correction.voidedBecause", { reason: debt.writeOffReason })
            : null,
        ]);
        return (
          <RecordRow
            key={debt.id}
            testId={`debt-${debt.id}`}
            href={debtHref(debt.id)}
            title={debtPartyLabel(debt, t)}
            meta={meta}
            badge={
              // The state badge already says "cancelled"; the correction
              // badge adds only what replaced an earlier debt.
              <span className="flex items-center gap-2">
                <CorrectionBadge correctsId={debt.correctsId} />
                <DebtStateBadge debt={debt} day={day} />
              </span>
            }
            amount={<Money amount={debt.initialAmount} />}
            muted={voided}
          />
        );
      })}
    </RecordList>
  );
}

/**
 * What is settled, cancelled or written off is history: one line each,
 * folded away, the way the fleet folds its archive. A full card for every
 * debt ever repaid put the ones still owed under a year of ones that are not.
 * The folds hold the latest few; the link under them reads the whole history.
 */
export async function DebtHistorySections({
  history,
  day,
}: {
  history: Awaited<ReturnType<typeof debtHistory>>;
  day: BusinessDay;
}) {
  const t = await getTranslations();
  const historyCut =
    history.settled.length < history.settledCount ||
    history.voided.length < history.voidedCount ||
    history.writtenOff.length < history.writtenOffCount;
  return (
    <>
      {/* What is settled or cancelled is history: one line each, folded away,
        the way the fleet folds its archive. A full card for every debt ever
        repaid put the ones still owed under a year of ones that are not. */}
      {history.settledCount > 0 ? (
        <LazyDisclosure
          testId="settled-debts"
          tone="quiet"
          icon="archive"
          summary={t("debt.settledHistory", { count: history.settledCount })}
        >
          <HistoryList debts={history.settled} day={day} />
        </LazyDisclosure>
      ) : null}

      {history.voidedCount > 0 ? (
        <LazyDisclosure
          testId="voided-debts"
          tone="quiet"
          icon="archive"
          summary={t("debt.voidedHistory", { count: history.voidedCount })}
        >
          <HistoryList debts={history.voided} day={day} />
        </LazyDisclosure>
      ) : null}

      {history.writtenOffCount > 0 ? (
        <LazyDisclosure
          testId="written-off-debts"
          tone="quiet"
          icon="archive"
          summary={t("debt.writtenOffHistory", { count: history.writtenOffCount })}
        >
          <HistoryList debts={history.writtenOff} day={day} />
        </LazyDisclosure>
      ) : null}

      {historyCut ? (
        <div>
          <ButtonLink href="/debts?history=all" variant="ghost" icon="calendar">
            {t("debt.showWholeHistory")}
          </ButtonLink>
        </div>
      ) : null}
    </>
  );
}
