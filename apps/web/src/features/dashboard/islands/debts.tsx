import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { type OutstandingList, outstandingDebtsByType } from "@mtm/services";
import { CurrencyName, Money } from "@/components/domain/money";
import { Icon } from "@/components/ui/icon";
import { SectionHeader } from "@/components/ui/page";
import { Tally, TallyBody, TallyRow } from "@/components/ui/tally";
import { TextLink } from "@/components/ui/text-link";

/**
 * What is owed both ways, as two lines: what the fleet owes its suppliers and
 * lenders, and what its drivers owe it. Never added together — they are not
 * one sum (`outstandingDebtsByType`). How many are late is the line's note;
 * each debt, its due date and its repayments are on the debts' screen.
 */
export async function DashboardDebts({ today }: { today: BusinessDay }) {
  const t = await getTranslations();
  const { suppliers, advances, arrears } = await outstandingDebtsByType(today);
  const late = (list: OutstandingList) =>
    list.lateCount > 0 ? (
      <span className="text-critical inline-flex items-center gap-1">
        <Icon name="alert" size="1em" />
        {t("debt.overdueCount", { count: list.lateCount })}
      </span>
    ) : list.debts.length > 0 ? (
      t("debts.openCount", { count: list.debts.length })
    ) : undefined;

  return (
    <section className="flex flex-col gap-3" data-testid="dashboard-debts">
      <SectionHeader
        title={t("debts.title")}
        help={t("debts.pageHelp")}
        action={
          <TextLink href="/debts" standalone className="gap-1">
            {t("common.seeAll")}
            <Icon name="chevronRight" size="1em" />
          </TextLink>
        }
      />
      <Tally head={{ label: t("debts.outstanding"), amount: <CurrencyName /> }}>
        <TallyBody>
          <TallyRow
            testId="dashboard-supplier-debts"
            label={t("debts.owed")}
            note={late(suppliers)}
            amount={<Money amount={suppliers.total} bare />}
            tone={suppliers.lateCount > 0 ? "critical" : "default"}
          />
          <TallyRow
            testId="dashboard-advances"
            label={t("debts.receivable")}
            note={late(advances)}
            amount={<Money amount={advances.total} bare />}
          />
          {arrears.debts.length > 0 ? (
            <TallyRow
              testId="dashboard-arrears"
              label={t("debts.shortfalls")}
              note={late(arrears)}
              amount={<Money amount={arrears.total} bare />}
              tone={arrears.lateCount > 0 ? "critical" : "default"}
            />
          ) : null}
        </TallyBody>
      </Tally>
    </section>
  );
}
