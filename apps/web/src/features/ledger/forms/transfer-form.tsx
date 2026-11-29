"use client";

import { useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Account, isMemberOf, type BusinessDay } from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { QueuedFormNotice } from "@/features/offline/queued-form-notice";
import { AccountSelect } from "@/components/domain/selects";
import { LiveFields } from "@/components/ui/live-fields";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormActions, FormPreview } from "@/components/ui/form-actions";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { positiveAmount, useQueuedSubmit } from "@/lib/offline/use-queued-submit";
import { prepareTransfer } from "@/features/ledger/payloads/entries";
import { reportFormatter } from "@/lib/report-format";
import { fieldMessage } from "@/lib/messages";
import { enumLabel } from "@mtm/platform/i18n";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * Moving cash between the two accounts, on its own page.
 *
 * Through the on-device queue, so a transfer typed without signal still lands
 * exactly once when the network returns.
 *
 * The submit is never greyed out. The adjustment form, bound to a server
 * action, takes every tap and says what is wrong; a save that would not take
 * a tap until some unstated condition was met read as broken next to it. The
 * refusals are the field's own, in words, where the field is.
 *
 * There are two accounts, so choosing one side is choosing the other: picking
 * "Depuis" the account "Vers" already names swaps "Vers", rather than leaving
 * the two equal for the submit to refuse. Under the fields, one line reads the
 * transfer back the way the journal will show it — the amount, out of which
 * account, into which — because a transfer the wrong way round is two legs to
 * void and two more to record.
 */

const other = (account: Account): Account =>
  account === Account.CASH ? Account.MAINTENANCE_FUND : Account.CASH;

export function TransferForm({ today }: { today: BusinessDay }) {
  const t = useTranslations();
  const { currency } = useFleetTerms();
  const money = reportFormatter({
    locale: useLocale(),
    currency,
    format: useFormatter(),
    t,
  });
  const { busy, notice, send, clearNotice, fieldErrors, formRef, alertRef } = useQueuedSubmit({
    successKey: "cashbook.transferRecorded",
  });
  const [date, setDate] = useState<string>(today);
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState<Account>(Account.CASH);
  const [to, setTo] = useState<Account>(Account.MAINTENANCE_FUND);
  const [label, setLabel] = useState("");

  const parsed = positiveAmount(amount);
  const preview =
    typeof parsed === "number" && from !== to
      ? t("cashbook.transferPreview", {
          amount: money.exact(parsed),
          from: enumLabel(t, "account", from),
          to: enumLabel(t, "account", to),
        })
      : null;

  const save = async () => {
    clearNotice();
    const kept = await send(prepareTransfer({ day: date, amountText: amount, from, to, label }));
    if (!kept) return;

    setAmount("");
    setLabel("");
  };

  return (
    <form
      ref={formRef}
      data-testid="transfer-form"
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
                data-testid="transfer-amount"
                value={amount}
                autoFocus
                onChange={(event) => setAmount(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("cashbook.transferFrom")}
            render={(control) => (
              <AccountSelect
                {...control}
                data-testid="transfer-from"
                value={from}
                onChange={(event) => {
                  const chosen = event.target.value;
                  if (!isMemberOf(Account, chosen)) return;
                  setFrom(chosen);
                  if (chosen === to) setTo(other(chosen));
                }}
              />
            )}
          />
          <LabelledField
            label={t("cashbook.transferTo")}
            error={fieldMessage(t, fieldErrors, "to")}
            render={(control) => (
              <AccountSelect
                {...control}
                data-testid="transfer-to"
                value={to}
                onChange={(event) => {
                  const chosen = event.target.value;
                  if (!isMemberOf(Account, chosen)) return;
                  setTo(chosen);
                  if (chosen === from) setFrom(other(chosen));
                }}
              />
            )}
          />
          <LabelledField
            className="sm:col-span-2"
            label={t("cashbook.transferReason")}
            error={fieldMessage(t, fieldErrors, "label")}
            render={(control) => (
              <Input
                {...control}
                data-testid="transfer-label"
                value={label}
                maxLength={200}
                enterKeyHint="done"
                onChange={(event) => setLabel(event.target.value)}
              />
            )}
          />
        </FormGrid>

        {preview ? <FormPreview testId="transfer-preview">{preview}</FormPreview> : null}

        <QueuedFormNotice notice={notice} alertRef={alertRef} />

        <FormActions>
          <Button type="submit" busy={busy}>
            {t("common.save")}
          </Button>
        </FormActions>
      </LiveFields>
    </form>
  );
}
