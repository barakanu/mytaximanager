"use client";

import { useEffect, useRef, useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Account, isMemberOf, type BusinessDay } from "@mtm/domain";
import { createAdjustment } from "@/app/actions/ledger";
import { RecordForm } from "@/components/domain/record-form";
import { AmountInput } from "@/components/domain/amount-input";
import { AccountSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField, Select } from "@/components/ui/field";
import { FormPreview } from "@/components/ui/form-actions";
import { fieldMessage } from "@/lib/messages";
import { positiveAmount } from "@/lib/offline/use-queued-submit";
import { reportFormatter } from "@/lib/report-format";
import { enumLabel } from "@mtm/platform/i18n";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * Reconciling a discrepancy in the open, on its own page.
 *
 * Cash in a box and cash in a journal do drift apart — a note handed over
 * without a slip, a rounding on a transfer. The choice is between recording the
 * difference with a reason attached, or someone editing an entry until the two
 * agree. This is the first option, and it is the only way to move a balance
 * with no operation behind it.
 *
 * The form asks for a direction rather than a sign, and says what the two
 * answers do to the account rather than to "the cash" — the fund is an account
 * too. Under the fields, one line reads the entry back the way the journal
 * will show it ("+6 000 FCFA sur Fonds d'entretien"), because an adjustment
 * cannot be edited afterwards and a manager about to add money they meant to
 * take out should see it before the tap, not in the journal.
 */
export function AdjustmentForm({ today }: { today: BusinessDay }) {
  const t = useTranslations();
  const locale = useLocale();
  const { currency } = useFleetTerms();
  const money = reportFormatter({
    locale,
    currency,
    format: useFormatter(),
    t,
  });
  const [account, setAccount] = useState<Account>(Account.CASH);
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [amount, setAmount] = useState("");
  const fields = useRef<HTMLDivElement>(null);

  // The fields stay uncontrolled: `RecordForm` resets the form itself once the
  // server has the entry, and controlled fields would keep their values
  // through that reset. The preview's copy of them is cleared by listening for
  // it instead of by owning them.
  useEffect(() => {
    const form = fields.current?.closest("form");
    if (!form) return;
    const cleared = () => {
      setAccount(Account.CASH);
      setDirection("IN");
      setAmount("");
    };
    form.addEventListener("reset", cleared);
    return () => form.removeEventListener("reset", cleared);
  }, []);

  const parsed = positiveAmount(amount);
  const preview =
    typeof parsed === "number"
      ? t("correction.adjustmentPreview", {
          amount: money.signed(direction === "OUT" ? -parsed : parsed),
          account: enumLabel(t, "account", account),
        })
      : null;

  return (
    <RecordForm
      action={createAdjustment}
      submitLabel={t("common.save")}
      successLabel={t("correction.adjustmentRecorded")}
      actions="sticky"
      mintsMutationId
    >
      {(errors, params) => (
        <div ref={fields} className="flex flex-col gap-4">
          <FormGrid>
            <LabelledField
              label={t("field.date")}
              error={fieldMessage(t, errors, "date", params, locale)}
              render={(control) => (
                <DateField {...control} name="date" today={today} defaultValue={today} required />
              )}
            />

            <LabelledField
              label={t("field.account")}
              render={(control) => (
                <AccountSelect
                  {...control}
                  name="account"
                  defaultValue={Account.CASH}
                  onChange={(event) => {
                    const chosen = event.target.value;
                    if (isMemberOf(Account, chosen)) setAccount(chosen);
                  }}
                />
              )}
            />

            <LabelledField
              // Was labelled "Actions", which named neither the field nor either
              // of its two answers.
              label={t("correction.direction")}
              render={(control) => (
                <Select
                  {...control}
                  name="direction"
                  defaultValue="IN"
                  data-testid="adjustment-direction"
                  onChange={(event) => setDirection(event.target.value === "OUT" ? "OUT" : "IN")}
                >
                  <option value="IN">{t("correction.directionIn")}</option>
                  <option value="OUT">{t("correction.directionOut")}</option>
                </Select>
              )}
            />

            <LabelledField
              label={t("field.amount")}
              error={fieldMessage(t, errors, "amount")}
              render={(control) => (
                <AmountInput
                  {...control}
                  name="amount"
                  required
                  autoFocus
                  data-testid="adjustment-amount"
                  onChange={(event) => setAmount(event.target.value)}
                />
              )}
            />

            <LabelledField
              className="sm:col-span-2"
              label={t("correction.adjustmentReason")}
              error={fieldMessage(t, errors, "reason")}
              render={(control) => (
                <Input
                  {...control}
                  name="reason"
                  required
                  maxLength={200}
                  autoComplete="off"
                  data-testid="adjustment-reason"
                />
              )}
            />
          </FormGrid>

          {preview ? <FormPreview testId="adjustment-preview">{preview}</FormPreview> : null}
        </div>
      )}
    </RecordForm>
  );
}
