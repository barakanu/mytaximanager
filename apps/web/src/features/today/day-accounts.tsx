import { getTranslations } from "next-intl/server";
import { Account, type AccountBalances, membersOf, type BusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { SectionHeader } from "@/components/ui/page";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { CashCountForm } from "@/features/cashbook/cash-count-form";
import { cashCountHref } from "@/lib/routes";
import { between } from "@/components/domain/row-parts";

/**
 * The drawer, at the end of the day on screen: what each account holds by the
 * books, and whether it was counted.
 *
 * A line to an account, as the cash book is read. The figure is what the
 * books say the account held that evening; the second line is the count
 * against it — matched, short or over by so much, or not made yet. An
 * uncounted account opens the count on this screen when the manager can
 * write, so the evening ends without leaving for the cash book.
 */
export async function DayAccounts({
  day,
  balances,
  counts,
  canWrite,
  children,
}: {
  day: BusinessDay;
  balances: AccountBalances;
  counts: readonly {
    readonly id: string;
    readonly account: Account;
    readonly countedAmount: number;
    readonly variance: number;
    readonly note: string | null;
  }[];
  canWrite: boolean;
  /** What is done with the money on the spot — the quick expense — under the heading. */
  children?: React.ReactNode;
}) {
  const t = await getTranslations();
  const held = (account: Account) =>
    account === "CASH" ? balances.cash : balances.maintenanceFund;

  return (
    <section className="flex flex-col gap-3" data-testid="day-counts">
      <SectionHeader title={t("today.drawer")} />
      {children}
      <RecordList label={t("today.drawer")}>
        {membersOf(Account).map((account) => {
          const count = counts.find((row) => row.account === account) ?? null;
          const amount = <Money amount={held(account)} />;
          if (count) {
            return (
              <RecordRow
                key={account}
                href={cashCountHref(count.id)}
                title={enumLabel(t, "account", account)}
                meta={
                  count.variance === 0 ? (
                    t("cashbook.countMatches")
                  ) : (
                    <>
                      {t("common.labelled", { label: t("cashbook.countGap") })}{" "}
                      <span data-testid={`count-gap-${account}`}>
                        <Money amount={count.variance} signed />
                      </span>
                      {count.note ? (
                        <>
                          {between(t("common.separator"))}
                          {count.note}
                        </>
                      ) : null}
                    </>
                  )
                }
                amount={amount}
              />
            );
          }
          if (canWrite) {
            return (
              <li key={account} data-testid={`count-${account}`} className="flex flex-col">
                <div className="flex min-h-14 min-w-0 items-center gap-3 px-4 py-3">
                  <span className="text-ink min-w-0 flex-1 text-base">
                    {enumLabel(t, "account", account)}
                  </span>
                  <span className="text-ink shrink-0 text-right text-base font-medium tabular-nums">
                    {amount}
                  </span>
                </div>
                <div className="border-line border-t px-4 pt-2 pb-3">
                  <LazyDisclosure
                    summary={t("cashbook.count")}
                    icon="plus"
                    tone="quiet"
                    testId={`count-form-${account}`}
                  >
                    <CashCountForm day={day} account={account} bookBalance={held(account)} />
                  </LazyDisclosure>
                </div>
              </li>
            );
          }
          return (
            <RecordRow
              key={account}
              title={enumLabel(t, "account", account)}
              meta={t("today.notCounted")}
              amount={amount}
            />
          );
        })}
      </RecordList>
    </section>
  );
}
