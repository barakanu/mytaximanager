"use client";

import { useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { ExpenseCategory } from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { OnThisDevice } from "@/features/offline/on-this-device";
import { QueuedFormNotice } from "@/features/offline/queued-form-notice";
import { ExpenseCategorySelect, MotorcycleSelect } from "@/components/domain/selects";
import { BelowZeroWarning, SavedExpenseFollowUp } from "@/features/expenses/expense-follow-ups";
import {
  PaidFromField,
  PaidFromSentence,
  StandDownField,
} from "@/features/expenses/expense-payment-fields";
import { Disclosure } from "@/components/ui/disclosure";
import { type DayBalances, type SavedFollowUp, savedFollowUp } from "@/features/expenses/paid-from";
import { type PayableChoice, useExpensePayment } from "@/features/expenses/use-expense-payment";
import { LiveFields } from "@/components/ui/live-fields";
import { Button } from "@/components/ui/button";
import { Input, LabelledField } from "@/components/ui/field";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { FormActions } from "@/components/ui/form-actions";
import { fieldMessage } from "@/lib/messages";
import { useEntryDay } from "@/lib/offline/use-entry-day";
import { useQueuedSubmit } from "@/lib/offline/use-queued-submit";
import { prepareExpense } from "@/features/ledger/payloads/entries";
import type { BusinessDay } from "@mtm/domain";
import { formatDay, sameYear } from "@/lib/day";

/**
 * Recording a cost where it is incurred.
 *
 * Fuel is bought at a pump, a repair is paid at the garage, and neither place
 * has a desk or a connection. Every other expense form in the application posts
 * to a server action and therefore needs the network; this one goes through the
 * on-device queue, exactly like the day's takings, so a cost paid in cash is
 * recorded while the receipt is still in hand rather than from memory that
 * evening.
 *
 * Deliberately short: an amount, a category and a few words, the motorcycle if
 * it is to hand. Anything else — the supplier, an attached photograph — can be
 * added later from the expense's own page, and asking for it standing at a
 * pump is how an entry ends up not being made at all.
 *
 * The cost is dated like the takings beside it: the day on screen. On a day
 * other than today the card says which day that is, because a manager catching
 * up on Tuesday's takings and typing Wednesday's fuel into the same screen has
 * dated the fuel a day early without being told.
 *
 * What it has kept on the device is listed right below it — the costs, and the
 * advances collected from the cards above, which are dated to this day too.
 * Closing the form on "saved on the device" and showing nothing else is how a
 * cost gets entered a second time by a manager who is not sure the first one
 * took.
 *
 * Paid from the cash box, there and then — except a repair, its parts or a
 * service, which the maintenance fund exists for. The sentence names that
 * account; another account is one tap away, and follows the category until
 * the manager picks one. A payment
 * that would take its account below the day's balance is warned about before
 * the save and again once the form closes, a repair cost names the
 * immobilisation it pays for, and an insurance paid for a motorcycle offers
 * to record its new paper — the full form's rules (`useExpensePayment`).
 */
export function QuickExpense({
  day: serverDay,
  today,
  renderedAsToday,
  ownerId,
  motorcycles,
  balances,
  payable,
}: {
  day: BusinessDay;
  /** The fleet's today: decides whether the year is worth printing on the day. */
  today: BusinessDay;
  renderedAsToday: boolean;
  ownerId: string;
  motorcycles: readonly { id: string; number: number }[];
  /** What the two accounts hold at the end of the day on screen, for the warning. */
  balances: DayBalances | null;
  /** The immobilisations a repair cost may still name. */
  payable: readonly PayableChoice[];
}) {
  const t = useTranslations();
  const locale = useLocale();
  const format = useFormatter();
  // Dated like the takings beside it: today in the fleet's calendar, even from a
  // page kept for a start with no network.
  const { day } = useEntryDay(serverDay, renderedAsToday);
  const { busy, notice, send, clearNotice, fieldErrors, formRef, alertRef } = useQueuedSubmit({
    successKey: "expense.recorded",
  });

  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const payment = useExpensePayment({ balances, payable });
  const { category, account, motorcycleId } = payment;
  const [description, setDescription] = useState("");
  // What the last saved cost leads to, shown once the form has closed.
  const [followUp, setFollowUp] = useState<SavedFollowUp | null>(null);
  const warning = payment.warning(amount);
  // The submit stays live and refuses with a sentence under the field: a
  // greyed button that does nothing when tapped is not a refusal.

  const save = async () => {
    clearNotice();
    const kept = await send(
      prepareExpense({
        day,
        amountText: amount,
        category,
        // The supplier is for the expense's own page, later.
        account,
        motorcycleId,
        description,
        supplier: "",
        standDownId: payment.standDownId,
      }),
    );
    if (!kept) return;

    setFollowUp(
      savedFollowUp({
        category,
        motorcycle: motorcycles.find((motorcycle) => motorcycle.id === motorcycleId) ?? null,
        day,
        belowZero: warning,
      }),
    );
    setAmount("");
    setDescription("");
    payment.clear();
    setOpen(false);
  };

  if (!open) {
    return (
      <div className="flex flex-col gap-2">
        <Button
          variant="secondary"
          size="lg"
          icon="plus"
          block
          onClick={() => {
            clearNotice();
            setFollowUp(null);
            setOpen(true);
          }}
          data-testid="quick-expense"
        >
          {t("today.quickExpense")}
        </Button>
        <QueuedFormNotice notice={notice} alertRef={alertRef} />
        <SavedExpenseFollowUp followUp={followUp} />
        <OnThisDevice ownerId={ownerId} kinds={["expense", "repayment"]} />
      </div>
    );
  }

  // The year is noise on a day of this year and essential on one from another,
  // the same rule the page's title follows.
  const dated = renderedAsToday
    ? null
    : t("today.quickExpenseDated", {
        date: formatDay(format, day, sameYear(day, today) ? "dayFullNoYear" : "dayFull"),
      });

  return (
    <Card>
      <CardHeader
        title={t("today.quickExpense")}
        description={
          dated ? (
            <>
              {t("today.quickExpenseHelp")} <span data-testid="quick-expense-dated">{dated}</span>
            </>
          ) : (
            t("today.quickExpenseHelp")
          )
        }
      />
      <CardBody>
        <form
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <LiveFields className="flex flex-col gap-4">
            <LabelledField
              label={t("field.amount")}
              error={fieldMessage(t, fieldErrors, "amount", undefined, locale)}
              render={(control) => (
                <AmountInput
                  {...control}
                  data-testid="quick-expense-amount"
                  value={amount}
                  autoFocus
                  className="text-lg"
                  onChange={(event) => setAmount(event.target.value)}
                />
              )}
            />

            <LabelledField
              label={t("field.category")}
              render={(control) => (
                <ExpenseCategorySelect
                  {...control}
                  data-testid="quick-expense-category"
                  value={category}
                  onChange={(event) => payment.setCategory(event.target.value as ExpenseCategory)}
                />
              )}
            />

            <PaidFromSentence payment={payment} />
            <Disclosure
              summary={t("expense.otherAccount")}
              tone="quiet"
              testId="quick-expense-otherwise"
            >
              <PaidFromField payment={payment} testId="quick-expense-account" />
            </Disclosure>

            <LabelledField
              label={t("field.description")}
              error={fieldMessage(t, fieldErrors, "description", undefined, locale)}
              render={(control) => (
                <Input
                  {...control}
                  data-testid="quick-expense-description"
                  value={description}
                  maxLength={200}
                  enterKeyHint="done"
                  onChange={(event) => setDescription(event.target.value)}
                />
              )}
            />

            {motorcycles.length > 0 ? (
              <LabelledField
                label={t("expense.attachedTo")}
                hint={t("expense.generalCostHelp")}
                render={(control) => (
                  <MotorcycleSelect
                    {...control}
                    motorcycles={motorcycles}
                    empty="generalCost"
                    value={motorcycleId}
                    onChange={(event) => payment.setMotorcycleId(event.target.value)}
                  />
                )}
              />
            ) : null}
            <StandDownField payment={payment} />

            <BelowZeroWarning warning={warning} />
            {notice?.tone === "critical" ? (
              <QueuedFormNotice notice={notice} alertRef={alertRef} />
            ) : null}

            <FormActions variant="inline">
              <Button type="submit" data-testid="quick-expense-save" busy={busy}>
                {t("common.save")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
            </FormActions>
          </LiveFields>
        </form>
      </CardBody>
    </Card>
  );
}
