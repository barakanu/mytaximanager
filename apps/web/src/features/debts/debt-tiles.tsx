import { getTranslations } from "next-intl/server";
import type { OutstandingList } from "@mtm/services";
import { CurrencyName, Money } from "@/components/domain/money";
import { Joined } from "@/components/domain/row-parts";
import { Icon } from "@/components/ui/icon";
import { Tally, TallyBody, TallyRow } from "@/components/ui/tally";

/**
 * What is owed, each way, as lines of a book that are not added up: what the
 * fleet owes its suppliers and lenders, what its drivers owe it in advances
 * and in short days. How many are open, and how many are late, is each line's
 * note — late in the alert's ink. Three tiles counted the late debts in a
 * tile of their own, apart from the sums they are late on.
 */
export async function DebtTiles({
  suppliers,
  advances,
  shortfalls,
}: {
  suppliers: OutstandingList;
  advances: OutstandingList;
  shortfalls: OutstandingList;
}) {
  const t = await getTranslations();
  const note = (list: OutstandingList, count: string) =>
    list.lateCount > 0 ? (
      <span className="text-critical inline-flex items-center gap-1 font-medium">
        <Icon name="alert" size="1em" />
        {/* One flex item: as three, the gap stood in for the spaces around
            the dot and wrote "2 dettes en cours·2 en retard". */}
        <span>
          <Joined parts={[count, t("debt.overdueCount", { count: list.lateCount })]} />
        </span>
      </span>
    ) : (
      count
    );

  return (
    <Tally head={{ label: t("debts.outstanding"), amount: <CurrencyName /> }}>
      <TallyBody>
        <TallyRow
          testId="debts-owed"
          label={t("debts.owed")}
          help={t("debts.owedHelp")}
          note={note(suppliers, t("debt.outstandingCount", { count: suppliers.debts.length }))}
          amount={<Money amount={suppliers.total} bare />}
          tone={suppliers.lateCount > 0 ? "critical" : "default"}
        />
        <TallyRow
          testId="debts-receivable"
          label={t("debts.receivable")}
          help={t("debts.receivableHelp")}
          note={note(advances, t("debt.advanceCount", { count: advances.debts.length }))}
          amount={<Money amount={advances.total} bare />}
        />
        {shortfalls.debts.length > 0 ? (
          <TallyRow
            testId="debts-shortfalls"
            label={t("debts.shortfalls")}
            note={note(shortfalls, t("debts.openCount", { count: shortfalls.debts.length }))}
            amount={<Money amount={shortfalls.total} bare />}
          />
        ) : null}
      </TallyBody>
    </Tally>
  );
}
