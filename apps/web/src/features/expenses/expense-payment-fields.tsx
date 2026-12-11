"use client";

import { useFormatter, useTranslations } from "next-intl";
import {
  Account,
  ExpenseCategory,
  businessDayOrNull,
  isMemberOf,
  type BusinessDay,
} from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { AccountSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { Disclosure } from "@/components/ui/disclosure";
import { LabelledField, Select } from "@/components/ui/field";
import { formatDay } from "@/lib/day";
import { paidFromFundByDefault } from "./paid-from";
import type { ExpensePayment, PayableChoice } from "./use-expense-payment";

/**
 * Settlement and the immobilisation a repair cost pays for, drawn the same
 * on the full form: the sentence names the account, and paying otherwise or
 * on credit is folded away, as is which stand-down a repair pays for
 * (`useExpensePayment`). The day's quick expense folds the account the same
 * way — fuel at the pump is cash.
 */

/**
 * Whether the cost leaves the drawer today, or is owed.
 *
 * The category names the account, in one sentence. Paying from another
 * account, or owing the cost, is folded away. A motorcycle purchase is never
 * on credit, so that choice offers only the account.
 */
export function SettlementFields({
  payment,
  day,
  today,
  accountTestId,
}: {
  payment: ExpensePayment;
  /** The day of the cost, as typed. */
  day: string;
  today: BusinessDay;
  accountTestId: string;
}) {
  const t = useTranslations();
  const paidFrom = <PaidFromField payment={payment} testId={accountTestId} />;
  const choice =
    payment.category === ExpenseCategory.ACQUISITION ? (
      paidFrom
    ) : (
      <>
        <SettlementChoice
          onCredit={payment.onCredit}
          onCreditChange={payment.setOnCredit}
          dueOn={payment.dueOn}
          onDueOnChange={payment.setDueOn}
          day={day}
          today={today}
          testId="expense-settlement"
        />
        {payment.onCredit ? null : paidFrom}
      </>
    );
  return (
    <>
      <PaidFromSentence payment={payment} />
      <Disclosure summary={t("expense.otherwise")} tone="quiet" testId="expense-otherwise">
        {choice}
      </Disclosure>
    </>
  );
}

/** The account the category chose, said in one sentence until someone picks another. */
export function PaidFromSentence({ payment }: { payment: ExpensePayment }) {
  const t = useTranslations();
  return (
    <p className="text-ink text-sm" data-testid="paid-from-sentence">
      {payment.onCredit
        ? t("expense.onCreditHelp")
        : t("expense.paidFromSentence", { account: payment.account })}
    </p>
  );
}

/**
 * Paid now or on credit, and — owed — when the bill falls due: the same two
 * fields on the full form and on a correction. The due date is a plan, the
 * one date here allowed to lie ahead, and nothing falls due before the day of
 * the cost, once what was typed for that day is a day at all.
 */
export function SettlementChoice({
  onCredit,
  onCreditChange,
  dueOn,
  onDueOnChange,
  day,
  today,
  testId,
}: {
  onCredit: boolean;
  onCreditChange: (onCredit: boolean) => void;
  dueOn: string;
  onDueOnChange: (dueOn: string) => void;
  /** The day of the cost, as typed. */
  day: string;
  today: BusinessDay;
  testId?: string;
}) {
  const t = useTranslations();
  return (
    <>
      <LabelledField
        label={t("expense.settlement")}
        hint={onCredit ? t("expense.onCreditHelp") : undefined}
        render={(control) => (
          <Select
            {...control}
            name="settlement"
            value={onCredit ? "CREDIT" : "PAID"}
            data-testid={testId}
            onChange={(event) => onCreditChange(event.target.value === "CREDIT")}
          >
            <option value="PAID">{t("expense.paidNow")}</option>
            <option value="CREDIT">{t("expense.onCredit")}</option>
          </Select>
        )}
      />
      {onCredit ? (
        <LabelledField
          label={t("common.optional", { label: t("field.dueOn") })}
          render={(control) => (
            <DateField
              {...control}
              name="dueOn"
              today={today}
              plan
              min={businessDayOrNull(day) ?? ""}
              value={dueOn}
              onChange={(event) => onDueOnChange(event.target.value)}
            />
          )}
        />
      ) : null}
    </>
  );
}

/** The account, following the category until the manager picks one, and saying so. */
export function PaidFromField({ payment, testId }: { payment: ExpensePayment; testId: string }) {
  const t = useTranslations();
  return (
    <LabelledField
      label={t("expense.paidFrom")}
      hint={
        paidFromFundByDefault(payment.category) && payment.account === Account.MAINTENANCE_FUND
          ? t("expense.paidFromFundHelp")
          : undefined
      }
      render={(control) => (
        <AccountSelect
          {...control}
          name="account"
          value={payment.account}
          data-testid={testId}
          onChange={(event) => {
            const chosen = event.target.value;
            if (isMemberOf(Account, chosen)) payment.pickAccount(chosen);
          }}
        />
      )}
    />
  );
}

/**
 * The immobilisation a repair, its parts or a service pays for: drawn only
 * when the entry is one and its motorcycle has one open to a bill, the
 * running or latest one chosen, "none" one line away.
 */
export function StandDownField({ payment }: { payment: ExpensePayment }) {
  const t = useTranslations();
  const format = useFormatter();
  if (payment.offered.length === 0) return null;

  const label = (standDown: PayableChoice) => {
    const reason = enumLabel(t, "standDownReason", standDown.reason);
    const from = formatDay(format, standDown.startsOn);
    return standDown.endsOn
      ? t("expense.standDownOptionEnded", { reason, from, to: formatDay(format, standDown.endsOn) })
      : t("expense.standDownOption", { reason, from });
  };

  return (
    <LabelledField
      label={t("expense.standDown")}
      hint={t("expense.standDownHelp")}
      render={(control) => (
        <Select
          {...control}
          name="standDownId"
          value={payment.standDownId}
          data-testid="expense-stand-down"
          onChange={(event) => payment.pickStandDown(event.target.value)}
        >
          {payment.offered.map((standDown) => (
            <option key={standDown.id} value={standDown.id}>
              {label(standDown)}
            </option>
          ))}
          <option value="">{t("common.none")}</option>
        </Select>
      )}
    />
  );
}
