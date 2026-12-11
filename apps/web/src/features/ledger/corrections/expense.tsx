"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ExpenseCategory, toMajorString, type BusinessDay } from "@mtm/domain";
import {
  AccountSelect,
  ExpenseCategorySelect,
  MotorcycleSelect,
} from "@/components/domain/selects";
import { Input, LabelledField } from "@/components/ui/field";
import { SettlementChoice } from "@/features/expenses/expense-payment-fields";
import { CorrectionAmountField, CorrectionDateField } from "@/features/ledger/corrections/fields";
import { prepareExpenseCorrection } from "@/features/ledger/payloads/corrections";
import { QueuedCorrectionForm } from "@/features/ledger/corrections/shell";
import { fieldMessage } from "@/lib/messages";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/** Correcting an expense's money facts through the offline queue. */
export function CorrectExpenseForm({
  id,
  date,
  amount,
  category,
  account,
  motorcycleId,
  description,
  supplier,
  standDownId = null,
  onCredit = false,
  dueOn = null,
  today,
  motorcycles,
}: {
  id: string;
  date: BusinessDay;
  amount: number;
  category: ExpenseCategory;
  account: string;
  motorcycleId: string | null;
  description: string;
  supplier: string | null;
  /** The immobilisation it paid for: kept while its motorcycle stays the same. */
  standDownId?: string | null;
  onCredit?: boolean;
  dueOn?: BusinessDay | null;
  today: BusinessDay;
  motorcycles: readonly { id: string; number: number }[];
}) {
  const t = useTranslations();
  const { currency } = useFleetTerms();
  const [amountText, setAmountText] = useState(() => toMajorString(amount, currency));
  const [day, setDay] = useState<string>(date);
  const [nextCategory, setNextCategory] = useState<string>(category);
  const [nextAccount, setNextAccount] = useState(account);
  const [credit, setCredit] = useState(onCredit);
  const [nextDueOn, setNextDueOn] = useState(dueOn ?? "");
  const [nextMotorcycleId, setNextMotorcycleId] = useState(motorcycleId ?? "");
  const [nextDescription, setNextDescription] = useState(description);
  const [nextSupplier, setNextSupplier] = useState(supplier ?? "");

  return (
    <QueuedCorrectionForm
      testId="correct-expense"
      id={id}
      prepare={(changeReason) =>
        prepareExpenseCorrection(
          {
            id,
            day,
            amountText,
            category: nextCategory,
            account: nextAccount,
            motorcycleId: nextMotorcycleId,
            description: nextDescription,
            supplier: nextSupplier,
            onCredit: credit,
            dueOn: nextDueOn,
            ...(standDownId && nextMotorcycleId === motorcycleId ? { standDownId } : {}),
          },
          changeReason,
        )
      }
    >
      {(fieldErrors) => (
        <>
          <CorrectionDateField
            today={today}
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
          <CorrectionAmountField
            error={fieldMessage(t, fieldErrors, "amount")}
            value={amountText}
            onChange={(event) => setAmountText(event.target.value)}
          />
          {/* A category no longer offered for entry (an advance's own) stays
              listed, so the select shows what the correction would send; the
              server says why not. */}
          <LabelledField
            label={t("field.category")}
            error={fieldMessage(t, fieldErrors, "category")}
            render={(control) => (
              <ExpenseCategorySelect
                {...control}
                keep={category}
                value={nextCategory}
                onChange={(event) => {
                  const chosen = event.target.value;
                  setNextCategory(chosen);
                  if (chosen === ExpenseCategory.ACQUISITION) setCredit(false);
                }}
              />
            )}
          />
          {/* A motorcycle purchase is never on credit: it is asked its account alone,
              as the full form asks it. */}
          {nextCategory === ExpenseCategory.ACQUISITION ? null : (
            <SettlementChoice
              onCredit={credit}
              onCreditChange={setCredit}
              dueOn={nextDueOn}
              onDueOnChange={setNextDueOn}
              day={day}
              today={today}
            />
          )}
          {credit ? null : (
            <LabelledField
              label={t("expense.paidFrom")}
              render={(control) => (
                <AccountSelect
                  {...control}
                  value={nextAccount}
                  onChange={(event) => setNextAccount(event.target.value)}
                />
              )}
            />
          )}
          <LabelledField
            label={t("expense.attachedTo")}
            render={(control) => (
              <MotorcycleSelect
                {...control}
                motorcycles={motorcycles}
                empty="generalCost"
                value={nextMotorcycleId}
                onChange={(event) => setNextMotorcycleId(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("field.description")}
            error={fieldMessage(t, fieldErrors, "description")}
            render={(control) => (
              <Input
                {...control}
                value={nextDescription}
                required
                maxLength={200}
                onChange={(event) => setNextDescription(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={
              credit ? t("field.supplier") : t("common.optional", { label: t("field.supplier") })
            }
            error={fieldMessage(t, fieldErrors, "supplier")}
            render={(control) => (
              <Input
                {...control}
                value={nextSupplier}
                maxLength={200}
                onChange={(event) => setNextSupplier(event.target.value)}
              />
            )}
          />
        </>
      )}
    </QueuedCorrectionForm>
  );
}
