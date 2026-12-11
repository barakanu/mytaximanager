"use client";

import { useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  ExpenseCategory,
  RevenueType,
  ShortfallReason,
  arrearsGap,
  isMemberOf,
  readMajorInput,
  needsShortfallReason,
  suggestRevenueType,
  toMajorString,
  type BusinessDay,
  type ExpenseCategory as Category,
} from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { ShortfallReasonSelect } from "@/components/domain/selects";
import { TakingsCostFields } from "@/features/today/card/takings-cost-fields";
import { Checkbox, Input, LabelledField } from "@/components/ui/field";
import { CorrectionAmountField, CorrectionDateField } from "@/features/ledger/corrections/fields";
import { prepareRevenueCorrection } from "@/features/ledger/payloads/corrections";
import { QueuedCorrectionForm } from "@/features/ledger/corrections/shell";
import { fieldMessage, translateMessage } from "@/lib/messages";
import { reportFormatter } from "@/lib/report-format";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/** Correcting a day's takings through the offline queue. */
export function CorrectRevenueForm({
  id,
  motorcycleId,
  date,
  amount,
  reason,
  note,
  dailyTarget,
  today,
  canOwe,
  initiallyOwed,
  takingsCost,
}: {
  id: string;
  motorcycleId: string;
  date: BusinessDay;
  amount: number;
  reason: string | null;
  note: string | null;
  dailyTarget: number;
  today: BusinessDay;
  /** A driver was on duty, and the day did not already collect a debt. */
  canOwe: boolean;
  /** The day already leaves the gap owed. */
  initiallyOwed: boolean;
  /** The cost paid from these takings, when the day has one. */
  takingsCost: {
    readonly amount: number;
    readonly category: Category;
    readonly description: string;
  } | null;
}) {
  const t = useTranslations();
  const { currency } = useFleetTerms();
  const money = reportFormatter({
    locale: useLocale(),
    currency,
    format: useFormatter(),
    t,
  });
  const [amountText, setAmountText] = useState(() =>
    toMajorString(amount - (takingsCost?.amount ?? 0), currency),
  );
  const [day, setDay] = useState<string>(date);
  const [shortfall, setShortfall] = useState(reason ?? "");
  const [entryNote, setEntryNote] = useState(note ?? "");
  const [owesArrears, setOwesArrears] = useState(initiallyOwed);
  const [costOpen, setCostOpen] = useState(takingsCost !== null);
  const [costAmount, setCostAmount] = useState(() =>
    takingsCost ? toMajorString(takingsCost.amount, currency) : "",
  );
  const [costCategory, setCostCategory] = useState<Category>(
    takingsCost?.category ?? ExpenseCategory.FUEL,
  );
  const [costDescription, setCostDescription] = useState(takingsCost?.description ?? "");
  const reading = readMajorInput(amountText, currency);
  const costReading = costOpen ? readMajorInput(costAmount, currency) : null;
  const notes = reading.ok ? reading.minorUnits : null;
  const paid = !costOpen ? 0 : costReading?.ok ? costReading.minorUnits : null;
  const earned = notes !== null && paid !== null ? notes + paid : null;
  const chosenReason = isMemberOf(ShortfallReason, shortfall) ? shortfall : null;
  const asksReason = earned === null || needsShortfallReason(earned, dailyTarget);
  const gap =
    canOwe && earned !== null
      ? arrearsGap({
          target: dailyTarget,
          handedOver: earned,
          type: earned === 0 ? RevenueType.NONE : suggestRevenueType(earned, dailyTarget),
          reason: chosenReason,
          owesTarget: true,
        })
      : 0;

  return (
    <QueuedCorrectionForm
      testId="correct-revenue"
      id={id}
      prepare={(changeReason) =>
        prepareRevenueCorrection(
          {
            id,
            motorcycleId,
            dailyTarget,
            day,
            amountText,
            shortfall: asksReason ? shortfall : "",
            note: entryNote,
            owesArrears: gap > 0 && owesArrears,
            takingsCost: {
              open: costOpen,
              had: takingsCost !== null,
              amountText: costAmount,
              category: costCategory,
              description: costDescription,
            },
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
            label={costOpen ? t("takingsCost.handedOver") : undefined}
            error={fieldMessage(t, fieldErrors, "amount")}
            hint={t("today.targetIs", { amount: money.exact(dailyTarget) })}
            value={amountText}
            onChange={(event) => setAmountText(event.target.value)}
          />
          <TakingsCostFields
            open={costOpen}
            onOpen={() => setCostOpen(true)}
            onClose={() => setCostOpen(false)}
            amount={costAmount}
            onAmount={setCostAmount}
            category={costCategory}
            onCategory={setCostCategory}
            description={costDescription}
            onDescription={setCostDescription}
            error={
              fieldErrors.takingsCost ? translateMessage(t, fieldErrors.takingsCost) : undefined
            }
            readBack={
              costOpen && earned !== null && costReading?.ok
                ? t("takingsCost.readBack", {
                    earned: money.exact(earned),
                    cost: money.exact(costReading.minorUnits),
                    category: enumLabel(t, "expenseCategory", costCategory),
                  })
                : undefined
            }
          />
          {asksReason ? (
            <LabelledField
              label={t("today.reasonRequired")}
              // A short day's refusal quotes the target it fell short of.
              error={fieldMessage(t, fieldErrors, "reason", { target: money.exact(dailyTarget) })}
              render={(control) => (
                <ShortfallReasonSelect
                  {...control}
                  keep={reason !== null && isMemberOf(ShortfallReason, reason) ? reason : null}
                  value={shortfall}
                  onChange={(event) => setShortfall(event.target.value)}
                />
              )}
            />
          ) : null}
          {gap > 0 ? (
            <Checkbox
              data-testid="correct-driver-owes"
              label={t("today.driverOwes", { amount: money.exact(gap) })}
              hint={t("today.driverOwesHint")}
              checked={owesArrears}
              onChange={(event) => setOwesArrears(event.target.checked)}
            />
          ) : null}
          <LabelledField
            label={t("common.optional", { label: t("field.note") })}
            error={fieldMessage(t, fieldErrors, "note")}
            render={(control) => (
              <Input
                {...control}
                value={entryNote}
                maxLength={500}
                onChange={(event) => setEntryNote(event.target.value)}
              />
            )}
          />
        </>
      )}
    </QueuedCorrectionForm>
  );
}
