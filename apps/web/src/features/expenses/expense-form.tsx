"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { BusinessDay, ExpenseCategory } from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { BelowZeroWarning, SavedExpenseFollowUp } from "./expense-follow-ups";
import { SettlementFields, StandDownField } from "./expense-payment-fields";
import { type DayBalances, type SavedFollowUp, savedFollowUp } from "./paid-from";
import { type ExpenseOpening, type PayableChoice, useExpensePayment } from "./use-expense-payment";
import { QueuedFormNotice } from "@/features/offline/queued-form-notice";
import { ExpenseCategorySelect, MotorcycleSelect } from "@/components/domain/selects";
import { LiveFields } from "@/components/ui/live-fields";
import { Button, ButtonLink } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormActions } from "@/components/ui/form-actions";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { useQueuedSubmit } from "@/lib/offline/use-queued-submit";
import { prepareExpense } from "@/features/ledger/payloads/entries";
import { fieldMessage } from "@/lib/messages";

/**
 * Full expense entry, on its own page.
 *
 * Today's quick expense already queued offline; this form is the same path with
 * every field, so a cost paid at a garage without signal still lands once. It
 * starts on the same category too — fuel, the cost bought most days — and puts
 * the caret in the amount as the page opens: the page is the form, and a
 * manager who opened it is here to type a figure.
 *
 * The submit is never greyed out: a save that takes the tap and says which
 * field is wrong is what every other form on the screen does, and the queued
 * check runs the same rules before anything is kept on the device.
 *
 * A saved entry empties the form for the next one and offers the list, where
 * what was just typed is shown — or, with no network, listed as still on the
 * device above it. The page draws the last few expenses under the form for the
 * same reason: a receipt is attached from the expense's own page, and that page
 * is one tap from here.
 *
 * What an expense declares has consequences, said here rather than done in
 * silence: a repair, its parts or a service is paid from the maintenance fund
 * unless the manager picks another account, and the form says so; a payment
 * that takes its account below the day's balance is warned about before the
 * save and again beside its confirmation; a repair cost names the
 * immobilisation it pays for; an insurance paid for a motorcycle offers to
 * record the new paper. The rules are `useExpensePayment`'s, shared with the
 * day's quick expense.
 *
 * Opened from a motorcycle back on the road ("Saisir la dépense de
 * réparation"), it starts on that repair, that motorcycle and that
 * immobilisation (`opening`).
 */
export function ExpenseForm({
  today,
  motorcycles,
  balances,
  payable,
  opening,
}: {
  today: BusinessDay;
  motorcycles: readonly { id: string; number: number }[];
  /** What the two accounts hold at the end of today, for the warning. */
  balances: DayBalances | null;
  /** The immobilisations a repair cost may still name. */
  payable: readonly PayableChoice[];
  opening?: ExpenseOpening;
}) {
  const t = useTranslations();
  const { busy, notice, send, clearNotice, fieldErrors, formRef, alertRef } = useQueuedSubmit({
    successKey: "expense.recorded",
  });
  const [date, setDate] = useState<string>(opening?.day ?? today);
  const [amount, setAmount] = useState("");
  const payment = useExpensePayment({ balances, payable, ...(opening ? { opening } : {}) });
  const { category, account, motorcycleId } = payment;
  const [description, setDescription] = useState("");
  const [supplier, setSupplier] = useState("");
  // Something was kept, on the server or on the device: the list is where to
  // see it, and the offer stays until the next entry is started — with what
  // the entry leads to, when it leads to something.
  const [saved, setSaved] = useState(false);
  const [followUp, setFollowUp] = useState<SavedFollowUp | null>(null);
  const warning = payment.warning(amount);

  const startNext = () => {
    setSaved(false);
    setFollowUp(null);
  };

  const save = async () => {
    clearNotice();
    const kept = await send(
      prepareExpense({
        day: date,
        amountText: amount,
        category,
        account,
        motorcycleId,
        description,
        supplier,
        standDownId: payment.standDownId,
        onCredit: payment.onCredit,
        dueOn: payment.dueOn,
      }),
    );
    if (!kept) return;

    setSaved(true);
    setFollowUp(
      savedFollowUp({
        category,
        motorcycle: motorcycles.find((motorcycle) => motorcycle.id === motorcycleId) ?? null,
        day: date,
        belowZero: warning,
      }),
    );
    setAmount("");
    setDescription("");
    setSupplier("");
    payment.clear();
  };

  return (
    <form
      ref={formRef}
      data-testid="add-expense"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <LiveFields className="flex flex-col gap-5">
        <FormGrid>
          <LabelledField
            label={t("field.date")}
            render={(control) => (
              <DateField
                {...control}
                value={date}
                today={today}
                required
                onChange={(event) => setDate(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("field.amount")}
            error={fieldMessage(t, fieldErrors, "amount")}
            render={(control) => (
              <AmountInput
                {...control}
                name="amount"
                value={amount}
                autoFocus
                onChange={(event) => {
                  startNext();
                  setAmount(event.target.value);
                }}
              />
            )}
          />
          <LabelledField
            label={t("field.category")}
            render={(control) => (
              <ExpenseCategorySelect
                {...control}
                name="category"
                value={category}
                onChange={(event) => payment.setCategory(event.target.value as ExpenseCategory)}
              />
            )}
          />
          <SettlementFields
            payment={payment}
            day={date}
            today={today}
            accountTestId="expense-account"
          />
          <LabelledField
            className="sm:col-span-2"
            label={t("field.description")}
            error={fieldMessage(t, fieldErrors, "description")}
            render={(control) => (
              <Input
                {...control}
                name="description"
                value={description}
                maxLength={200}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("expense.attachedTo")}
            hint={t("expense.generalCostHelp")}
            render={(control) => (
              <MotorcycleSelect
                {...control}
                name="motorcycleId"
                motorcycles={motorcycles}
                empty="generalCost"
                value={motorcycleId}
                onChange={(event) => payment.setMotorcycleId(event.target.value)}
              />
            )}
          />
          <StandDownField payment={payment} />
          <LabelledField
            label={
              payment.onCredit
                ? t("field.supplier")
                : t("common.optional", { label: t("field.supplier") })
            }
            error={fieldMessage(t, fieldErrors, "supplier")}
            render={(control) => (
              <Input
                {...control}
                name="supplier"
                value={supplier}
                maxLength={200}
                enterKeyHint="done"
                onChange={(event) => setSupplier(event.target.value)}
              />
            )}
          />
        </FormGrid>

        <BelowZeroWarning warning={warning} />
        <QueuedFormNotice notice={notice} alertRef={alertRef} />
        {saved ? <SavedExpenseFollowUp followUp={followUp} /> : null}

        <FormActions>
          <Button type="submit" busy={busy}>
            {t("common.save")}
          </Button>
          {saved ? (
            <ButtonLink href="/expenses" variant="ghost" data-testid="view-expenses">
              {t("expense.viewList")}
            </ButtonLink>
          ) : null}
        </FormActions>
      </LiveFields>
    </form>
  );
}
