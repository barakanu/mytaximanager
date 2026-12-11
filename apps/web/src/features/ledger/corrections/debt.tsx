"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Account,
  DebtType,
  businessDayOrNull,
  isDriverAdvance,
  loanCashFlow,
  toMajorString,
  type BusinessDay,
} from "@mtm/domain";
import { AccountSelect, DriverSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { Input, LabelledField, Textarea } from "@/components/ui/field";
import { CorrectionAmountField, CorrectionDateField } from "@/features/ledger/corrections/fields";
import { prepareDebtCorrection } from "@/features/ledger/payloads/corrections";
import { QueuedCorrectionForm } from "@/features/ledger/corrections/shell";
import { fieldMessage } from "@/lib/messages";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/** Correcting a debt's money facts through the offline queue. */
export function CorrectDebtForm({
  id,
  type,
  counterparty,
  driverId,
  initialAmount,
  contractedOn,
  dueOn,
  description,
  account,
  today,
  drivers,
}: {
  id: string;
  type: DebtType;
  counterparty: string | null;
  driverId: string | null;
  initialAmount: number;
  contractedOn: BusinessDay;
  dueOn: BusinessDay | null;
  description: string | null;
  account: string | null;
  today: BusinessDay;
  drivers: readonly { id: string; name: string }[];
}) {
  const t = useTranslations();
  const { currency } = useFleetTerms();
  const isAdvance = isDriverAdvance(type);
  const movesCash = loanCashFlow(type) !== null;
  const [amountText, setAmountText] = useState(() => toMajorString(initialAmount, currency));
  const [openedOn, setOpenedOn] = useState<string>(contractedOn);
  const [nextDueOn, setNextDueOn] = useState(dueOn ?? "");
  const [nextCounterparty, setNextCounterparty] = useState(counterparty ?? "");
  const [nextDriverId, setNextDriverId] = useState(driverId ?? "");
  const [nextDescription, setNextDescription] = useState(description ?? "");
  const [nextAccount, setNextAccount] = useState<string>(account ?? Account.CASH);

  return (
    <QueuedCorrectionForm
      testId="correct-debt"
      id={id}
      prepare={(changeReason) =>
        prepareDebtCorrection(
          {
            id,
            type,
            amountText,
            contractedOn: openedOn,
            dueOn: nextDueOn,
            counterparty: nextCounterparty,
            driverId: nextDriverId,
            description: nextDescription,
            account: nextAccount,
          },
          changeReason,
        )
      }
    >
      {(fieldErrors) => (
        <>
          <CorrectionAmountField
            label={t("field.initialAmount")}
            error={fieldMessage(t, fieldErrors, "initialAmount")}
            value={amountText}
            onChange={(event) => setAmountText(event.target.value)}
          />
          <CorrectionDateField
            label={t("field.contractedOn")}
            today={today}
            value={openedOn}
            onChange={(event) => setOpenedOn(event.target.value)}
          />
          {isAdvance ? (
            <>
              <LabelledField
                label={t("driver.one")}
                render={(control) => (
                  <DriverSelect
                    {...control}
                    drivers={drivers}
                    value={nextDriverId}
                    required
                    onChange={(event) => setNextDriverId(event.target.value)}
                  />
                )}
              />
              <LabelledField
                label={t("debt.paidFrom")}
                render={(control) => (
                  <AccountSelect
                    {...control}
                    value={nextAccount}
                    onChange={(event) => setNextAccount(event.target.value)}
                  />
                )}
              />
            </>
          ) : (
            <>
              <LabelledField
                label={type === DebtType.CASH_LOAN ? t("field.lender") : t("field.supplier")}
                render={(control) => (
                  <Input
                    {...control}
                    value={nextCounterparty}
                    required
                    maxLength={200}
                    onChange={(event) => setNextCounterparty(event.target.value)}
                  />
                )}
              />
              {movesCash ? (
                <LabelledField
                  label={t("debt.collectedInto")}
                  render={(control) => (
                    <AccountSelect
                      {...control}
                      value={nextAccount}
                      onChange={(event) => setNextAccount(event.target.value)}
                    />
                  )}
                />
              ) : null}
            </>
          )}
          {/* A plan, the one date here allowed to lie ahead; and nothing falls
              due before the day it was contracted, once that is a day at all. */}
          <LabelledField
            label={t("common.optional", { label: t("field.dueOn") })}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                plan
                min={businessDayOrNull(openedOn) ?? ""}
                value={nextDueOn}
                onChange={(event) => setNextDueOn(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.description") })}
            render={(control) => (
              <Textarea
                {...control}
                value={nextDescription}
                maxLength={2000}
                onChange={(event) => setNextDescription(event.target.value)}
              />
            )}
          />
        </>
      )}
    </QueuedCorrectionForm>
  );
}
