import { getTranslations } from "next-intl/server";
import { rankByUrgency, type BusinessDay } from "@mtm/domain";
import type { OutstandingByType, StandingDebt } from "@mtm/services";
import { Badge } from "@/components/ui/badge";
import { SectionHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { TextLink } from "@/components/ui/text-link";
import { DebtTiles } from "@/features/debts/debt-tiles";
import { DebtRow } from "@/features/debts/debt-row";
import { LateDebtSettle } from "./late-debt-settle";

/** Past this many late debts, the rest wait on the Debts screen. */
const MOST_LATE_LISTED = 5;

/** Counts and late total for the day's debts strip — kept pure for tests. */
export function openDebtsStanding(owed: OutstandingByType): {
  readonly openCount: number;
  readonly lateCount: number;
} {
  return {
    openCount: owed.suppliers.debts.length + owed.advances.debts.length + owed.arrears.debts.length,
    lateCount: owed.suppliers.lateCount + owed.advances.lateCount + owed.arrears.lateCount,
  };
}

/** Late debts only, largest and oldest first — what to settle before leaving Today. */
export function lateDebtsToSettle(
  owed: OutstandingByType,
  limit = MOST_LATE_LISTED,
): readonly StandingDebt[] {
  const late = [...owed.suppliers.debts, ...owed.advances.debts, ...owed.arrears.debts].filter(
    (debt) => debt.standing.overdue,
  );
  return rankByUrgency(late).slice(0, limit);
}

/**
 * What is still owed, both ways, on the day: the same figures as Debts, and
 * the late ones with the form to repay or collect on this screen. Absent when
 * nothing is open.
 */
export async function OpenDebts({
  owed,
  day,
  canWrite,
}: {
  readonly owed: OutstandingByType;
  readonly day: BusinessDay;
  /** A manager on an open subscription settles late debts here. */
  readonly canWrite: boolean;
}) {
  const { openCount, lateCount } = openDebtsStanding(owed);
  if (openCount <= 0) return null;
  const t = await getTranslations("today");
  const late = lateDebtsToSettle(owed);
  return (
    <section className="flex flex-col gap-3" data-testid="day-open-debts">
      <SectionHeader
        title={t("openDebtsTitle")}
        help={t("openDebtsHelp")}
        action={
          <span className="flex flex-wrap items-center justify-end gap-2">
            {lateCount > 0 ? (
              <Badge tone="critical" icon="alert">
                {t("openDebtsLate", { count: lateCount })}
              </Badge>
            ) : (
              <Badge tone="warning">{t("openDebtsOpen", { count: openCount })}</Badge>
            )}
            <TextLink href="/debts" standalone>
              {t("openDebtsLink")}
            </TextLink>
          </span>
        }
      />
      <DebtTiles suppliers={owed.suppliers} advances={owed.advances} shortfalls={owed.arrears} />
      {late.length > 0 ? (
        <div className="flex flex-col gap-2">
          {canWrite ? <p className="text-ink-muted text-sm">{t("openDebtsLateList")}</p> : null}
          <RecordList label={t("openDebtsLateList")} testId="day-late-debts">
            {late.map((debt) =>
              canWrite ? (
                <LateDebtSettle key={debt.id} debt={debt} day={day} />
              ) : (
                <DebtRow key={debt.id} debt={debt} day={day} flagged />
              ),
            )}
          </RecordList>
        </div>
      ) : null}
    </section>
  );
}
