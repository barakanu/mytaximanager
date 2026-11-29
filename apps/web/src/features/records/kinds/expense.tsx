import { getFormatter } from "next-intl/server";
import { dateToBusinessDay, defaultExpenseAccount } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import {
  currentBusinessDay,
  getExpense,
  ledgerLinesOf,
  selectableMotorcycles,
  standDownCost,
} from "@mtm/services";
import { formatDay } from "@/lib/day";
import { debtHref, expenseHref, revenueHref } from "@/lib/routes";
import { PaidForStandDown } from "@/features/expenses/paid-for-stand-down";
import { withCurrent } from "@/lib/fleet-options";
import { Joined } from "@/components/domain/row-parts";
import { EntityLink } from "@/components/ui/entity-link";
import { Fact } from "@/components/ui/stat";
import { TextLink } from "@/components/ui/text-link";
import { RecordAmount } from "@/features/ledger/record/record-amount";
import { VoidForm } from "@/features/ledger/record/void-form";
import { CorrectExpenseForm } from "@/features/ledger/corrections/expense";
import { ExpenseDetailsForm } from "@/features/expenses/expense-details-form";
import { voidExpenseEntry } from "@/app/actions/expenses";
import { recordKind } from "../record-kind";

/**
 * A cost: paid from an account, or owed as a supplier debt until it is paid.
 * A quick expense recorded at the pump owes its supplier, which the short
 * form below the correction asks for.
 */
export const EXPENSE = recordKind({
  titleKey: "expense.one",
  entity: "Expense",
  load: getExpense,
  document: { href: expenseHref, lineage: (expense) => expense },
  async view(expense, { manager, t }) {
    const [today, format] = await Promise.all([currentBusinessDay(), getFormatter()]);
    const [lines, motorcycles, standDownSpent] = await Promise.all([
      ledgerLinesOf({ expenseId: expense.id }),
      selectableMotorcycles(today),
      expense.standDown ? standDownCost(expense.standDown.id) : 0,
    ]);
    const day = dateToBusinessDay(expense.date);
    const voided = expense.voidedAt !== null;
    return {
      header: {
        kind: "EXPENSE",
        title: expense.description,
        date: expense.date,
        back: { href: "/expenses", screen: t("nav.expenses") },
      },
      voided: expense.voidedAt
        ? { voidedAt: expense.voidedAt, voidedBy: expense.voidedBy, reason: expense.voidReason }
        : null,
      facts: {
        amount: (
          <RecordAmount
            label={t("field.amount")}
            amount={expense.amount}
            direction="out"
            voided={voided}
          />
        ),
        recordedBy: expense.createdBy,
        children: (
          <>
            <Fact
              label={t("field.category")}
              value={enumLabel(t, "expenseCategory", expense.category)}
              tone="muted"
            />
            {expense.debt ? (
              // The form's own question and its answer, then the debt the
              // answer opened, named and linked as a motorcycle is: "À
              // crédit" was the label once, over a link that said "see".
              <Fact
                label={t("expense.settlement")}
                value={
                  <Joined
                    parts={[
                      t("expense.onCredit"),
                      <TextLink
                        key="debt"
                        href={debtHref(expense.debt.id)}
                        tone="quiet"
                        data-testid="expense-credit-debt"
                      >
                        {t("expense.linkedDebt")}
                      </TextLink>,
                    ]}
                  />
                }
                tone="muted"
              />
            ) : (
              <Fact
                label={t("expense.paidFrom")}
                value={enumLabel(t, "account", expense.account ?? "CASH")}
                tone="muted"
              />
            )}
            <Fact
              label={t("expense.attachedTo")}
              value={
                expense.motorcycle ? (
                  <EntityLink
                    entity={{
                      kind: "motorcycle",
                      id: expense.motorcycle.id,
                      number: expense.motorcycle.number,
                    }}
                    tone="quiet"
                  />
                ) : (
                  t("expense.generalCost")
                )
              }
              tone="muted"
            />
            {expense.standDown && expense.motorcycle ? (
              <PaidForStandDown
                motorcycleId={expense.motorcycle.id}
                standDown={expense.standDown}
                spent={standDownSpent}
              />
            ) : null}
            {expense.settledWithRevenue ? (
              <Fact
                label={t("takingsCost.amount")}
                value={
                  <TextLink
                    href={revenueHref(expense.settledWithRevenue.id)}
                    tone="quiet"
                    data-testid="takings-cost-day"
                  >
                    {t("takingsCost.withTheTakings", {
                      number: expense.settledWithRevenue.motorcycle.number,
                      day: formatDay(format, dateToBusinessDay(expense.settledWithRevenue.date)),
                    })}
                  </TextLink>
                }
                tone="muted"
              />
            ) : null}
            {expense.supplier ? (
              <Fact label={t("field.supplier")} value={expense.supplier} tone="muted" />
            ) : null}
          </>
        ),
      },
      documents: {
        subject: { expenseId: expense.id },
        day,
        initial: expense.attachments,
        readOnly: !manager,
      },
      corrections:
        !voided && manager ? (
          expense.settledWithRevenue ? (
            // The amount and the category move with the day's takings. The
            // words can still be completed here; voiding it alone is refused.
            <ExpenseDetailsForm
              expenseId={expense.id}
              description={expense.description}
              supplier={expense.supplier}
            />
          ) : (
            <>
              <CorrectExpenseForm
                id={expense.id}
                date={day}
                amount={expense.amount}
                category={expense.category}
                // Owed, it names no account: paid after all, it starts on the one
                // its category is paid from, as a new entry would.
                account={expense.account ?? defaultExpenseAccount(expense.category)}
                motorcycleId={expense.motorcycle?.id ?? null}
                description={expense.description}
                supplier={expense.supplier}
                standDownId={expense.standDown?.id ?? null}
                onCredit={expense.debt !== null}
                dueOn={expense.debt?.dueOn ? dateToBusinessDay(expense.debt.dueOn) : null}
                today={today}
                motorcycles={withCurrent(motorcycles, expense.motorcycle)}
              />
              {/* A quick expense recorded at the pump owes its supplier; the
                short form asks for that and nothing that moves money. */}
              {expense.supplier ? null : (
                <ExpenseDetailsForm
                  expenseId={expense.id}
                  description={expense.description}
                  supplier={expense.supplier}
                  variant="supplier"
                />
              )}
              <VoidForm id={expense.id} action={voidExpenseEntry} />
            </>
          )
        ) : null,
      trail: { lines, canRevert: manager && expense.settledWithRevenue === null },
    };
  },
});
