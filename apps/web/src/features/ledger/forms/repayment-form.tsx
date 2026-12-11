"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Account, isMemberOf, type BusinessDay } from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { QueuedFormNotice } from "@/features/offline/queued-form-notice";
import { AccountSelect } from "@/components/domain/selects";
import { LiveFields } from "@/components/ui/live-fields";
import { DateField } from "@/components/ui/date-field";
import { Input, LabelledField } from "@/components/ui/field";
import { FormActions } from "@/components/ui/form-actions";
import { Button } from "@/components/ui/button";
import { fieldMessage } from "@/lib/messages";
import { useQueuedSubmit } from "@/lib/offline/use-queued-submit";
import { prepareRepayment } from "@/features/ledger/payloads/entries";

/**
 * Collecting an advance or repaying a supplier.
 *
 * Both move cash and both go through the offline queue: a collection taken in
 * the yard with no signal must still land exactly once when the network
 * returns.
 *
 * Always inside a disclosure — under a card on the day's screen, under the
 * debt on its own page — so the caret goes to the amount as the panel opens,
 * and the save is an ordinary row rather than a bar pinned to the screen.
 */
export function RepaymentForm({
  debtId,
  openedOn,
  today,
  isAdvance,
}: {
  debtId: string;
  /** The day the debt was opened: nothing is repaid before it existed. */
  openedOn: BusinessDay;
  today: BusinessDay;
  isAdvance: boolean;
}) {
  const t = useTranslations();
  const { busy, notice, send, clearNotice, fieldErrors, formRef, alertRef } = useQueuedSubmit();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string>(today);
  const [account, setAccount] = useState<Account>(Account.CASH);
  const [note, setNote] = useState("");

  const save = async () => {
    clearNotice();
    const kept = await send(
      prepareRepayment({ debtId, day: date, amountText: amount, account, note }),
    );
    if (!kept) return;

    setAmount("");
    setNote("");
  };

  return (
    <form
      ref={formRef}
      data-testid={`repay-debt-${debtId}`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <LiveFields className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <LabelledField
            label={t("field.amount")}
            error={fieldMessage(t, fieldErrors, "amount")}
            render={(control) => (
              <AmountInput
                {...control}
                value={amount}
                required
                autoFocus
                data-testid="repay-amount"
                onChange={(event) => setAmount(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("field.date")}
            render={(control) => (
              <DateField
                {...control}
                value={date}
                today={today}
                min={openedOn}
                required
                onChange={(event) => setDate(event.target.value)}
              />
            )}
          />
          {/* Cash comes back in for an advance and goes out for a supplier, and
            the account field said "paid from" for both. */}
          <LabelledField
            label={isAdvance ? t("debt.collectedInto") : t("debt.repaidFrom")}
            render={(control) => (
              <AccountSelect
                {...control}
                value={account}
                onChange={(event) => {
                  const chosen = event.target.value;
                  if (isMemberOf(Account, chosen)) setAccount(chosen);
                }}
              />
            )}
          />
          <LabelledField
            className="sm:col-span-3"
            label={t("common.optional", { label: t("field.note") })}
            render={(control) => (
              <Input
                {...control}
                value={note}
                maxLength={2000}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          />
        </div>

        <QueuedFormNotice notice={notice} alertRef={alertRef} />

        <FormActions variant="inline">
          <Button type="submit" busy={busy}>
            {isAdvance ? t("debt.collect") : t("debt.repay")}
          </Button>
        </FormActions>
      </LiveFields>
    </form>
  );
}
