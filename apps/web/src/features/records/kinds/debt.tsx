import { getFormatter } from "next-intl/server";
import { dateToBusinessDay, isDriverReceivable } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import {
  currentBusinessDay,
  getDebt,
  getDebtAccount,
  isRecentlyReauthenticated,
  selectableDrivers,
} from "@mtm/services";
import { voidDebtEntry } from "@/app/actions/debts";
import { Money } from "@/components/domain/money";
import { EntityLink } from "@/components/ui/entity-link";
import { Fact } from "@/components/ui/stat";
import { TextLink } from "@/components/ui/text-link";
import { DebtDetailsForm } from "@/features/debts/debt-details-form";
import { DebtOutstanding } from "@/features/debts/debt-outstanding";
import { DebtRepayments } from "@/features/debts/debt-repayments";
import { DebtStateBadge } from "@/features/debts/debt-state-badge";
import { WriteOffForm } from "@/features/debts/write-off-form";
import { CorrectDebtForm } from "@/features/ledger/corrections/debt";
import { VoidForm } from "@/features/ledger/record/void-form";
import { withCurrent } from "@/lib/fleet-options";
import { accountName, debtPartyLabel, driverName } from "@/lib/names";
import { debtHref, expenseHref, revenueHref } from "@/lib/routes";
import { recordKind } from "../record-kind";

/**
 * One debt: a balance owed to a supplier, money borrowed, or an advance a
 * driver owes back.
 *
 * What is still owed is the record's amount, with how far the repayments have
 * got under it; then the facts, the repayments themselves (each a row into its
 * own page), and — for the manager — the way to record the next one and the
 * corrections. The badge is the list's own component, so the two screens
 * cannot disagree about whether this debt is late.
 *
 * An advance still owed may be written off; one written off says when, by
 * whom, why and for how much, takes no repayment, and is neither corrected
 * nor voided until the write-off is reverted from the history below.
 */
export const DEBT = recordKind({
  titleKey: "debt.one",
  entity: "Debt",
  load: getDebt,
  document: { href: debtHref, lineage: (debt) => debt },
  async view(debt, { user, manager, t }) {
    const [today, drivers, account, format] = await Promise.all([
      currentBusinessDay(),
      selectableDrivers(),
      // An advance's paying account is on its LOAN line, not on the debt.
      getDebtAccount(debt.id),
      getFormatter(),
    ]);
    const voided = debt.voidedAt !== null;
    const writtenOff = debt.writtenOffAt !== null;
    const contractedOn = dateToBusinessDay(debt.contractedOn);
    const dueOn = debt.dueOn ? dateToBusinessDay(debt.dueOn) : null;
    return {
      header: {
        kind: { label: enumLabel(t, "debtType", debt.type) },
        title: debtPartyLabel(debt, t),
        date: debt.contractedOn,
        description: t("debt.contractedOnDate", {
          date: format.dateTime(debt.contractedOn, "dayFull"),
        }),
        back: { href: "/debts", screen: t("nav.debts") },
        // A voided debt wears the header's own badge; the state is for one that stands.
        actions: voided ? null : <DebtStateBadge debt={debt} day={today} />,
      },
      voided: debt.voidedAt
        ? { voidedAt: debt.voidedAt, voidedBy: debt.voidedBy, reason: debt.voidReason }
        : null,
      facts: {
        amount: <DebtOutstanding debt={debt} />,
        recordedBy: debt.createdBy,
        children: (
          <>
            {/* A debt that stands reads its initial amount under the bar,
                "repaid: … of …"; a voided one has no bar to read it from. */}
            {voided ? (
              <Fact
                label={t("field.initialAmount")}
                value={<Money amount={debt.initialAmount} />}
              />
            ) : null}
            {debt.driver ? (
              <Fact
                label={t("driver.one")}
                value={
                  <EntityLink
                    entity={{ kind: "driver", id: debt.driver.id, name: debt.driver.name }}
                    tone="quiet"
                  />
                }
                tone="muted"
              />
            ) : null}
            {account ? (
              <Fact
                label={debt.type === "DRIVER_LOAN" ? t("debt.paidFrom") : t("debt.collectedInto")}
                value={enumLabel(t, "account", account)}
                tone="muted"
              />
            ) : null}
            {debt.expense ? (
              <Fact
                label={t("expense.one")}
                value={
                  <TextLink
                    href={expenseHref(debt.expense.id)}
                    tone="quiet"
                    data-testid="debt-credit-expense"
                  >
                    {debt.expense.description}
                  </TextLink>
                }
                tone="muted"
              />
            ) : null}
            {debt.revenue ? (
              <Fact
                label={t("ledgerKind.REVENUE")}
                value={
                  <TextLink
                    href={revenueHref(debt.revenue.id)}
                    tone="quiet"
                    data-testid="debt-arrears-day"
                  >
                    {t("motorcycle.label", { number: debt.revenue.motorcycle.number })}
                  </TextLink>
                }
                tone="muted"
              />
            ) : null}
            {debt.dueOn ? (
              <Fact label={t("field.dueOn")} value={format.dateTime(debt.dueOn, "dayLong")} />
            ) : null}
            {/* A cost on credit hands its description to its debt: the link
                above already reads it, so it is written again only once it
                has been changed. */}
            {debt.description && debt.description !== debt.expense?.description ? (
              <Fact
                label={t("field.description")}
                value={debt.description}
                tone="muted"
                className="sm:col-span-2"
              />
            ) : null}
            {debt.writtenOffAt ? (
              <>
                <Fact
                  label={t("debt.writtenOffAmount")}
                  value={<Money amount={debt.writtenOff} />}
                />
                <Fact
                  label={t("field.writeOffReason")}
                  value={
                    <span data-testid="debt-written-off">
                      {debt.writeOffReason}
                      <span className="text-ink-faint block text-sm">
                        {t("debt.writtenOffOnBy", {
                          date: format.dateTime(debt.writtenOffAt, "instantNumeric"),
                          name: debt.writtenOffBy
                            ? accountName(debt.writtenOffBy.name, t)
                            : t("history.system"),
                        })}
                      </span>
                    </span>
                  }
                  tone="muted"
                  className="sm:col-span-2"
                />
              </>
            ) : null}
          </>
        ),
      },
      related: <DebtRepayments debt={debt} today={today} isManager={manager} />,
      corrections:
        !voided && manager ? (
          <>
            {isDriverReceivable(debt.type) && !writtenOff && debt.outstanding > 0 ? (
              <WriteOffForm
                debtId={debt.id}
                arrears={debt.type === "DRIVER_ARREARS"}
                reauthConfirmed={isRecentlyReauthenticated(user.reauthenticatedAt)}
              />
            ) : null}
            {/* Written off, the facts wait for the write-off to be reverted. */}
            {writtenOff ? null : debt.expense ? (
              <p className="text-ink-faint text-sm">{t("expense.voidFromExpense")}</p>
            ) : debt.revenue ? (
              <p className="text-ink-faint text-sm">{t("debt.arrearsWithTheDay")}</p>
            ) : (
              <CorrectDebtForm
                id={debt.id}
                type={debt.type}
                counterparty={debt.counterparty}
                driverId={debt.driver?.id ?? null}
                initialAmount={debt.initialAmount}
                contractedOn={contractedOn}
                dueOn={dueOn}
                description={debt.description}
                account={account}
                today={today}
                drivers={withCurrent(
                  drivers.map((driver) => ({ id: driver.id, name: driver.name })),
                  debt.driver
                    ? { id: debt.driver.id, name: driverName(debt.driver.name, t) }
                    : null,
                )}
              />
            )}
            <DebtDetailsForm
              debtId={debt.id}
              contractedOn={contractedOn}
              dueOn={dueOn}
              description={debt.description}
              today={today}
            />
            {writtenOff || debt.expense || debt.revenue ? null : (
              <VoidForm id={debt.id} action={voidDebtEntry} />
            )}
          </>
        ) : null,
      trail: { canRevert: manager },
    };
  },
});
