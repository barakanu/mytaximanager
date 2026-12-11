"use client";

import { useTranslations } from "next-intl";
import type { ShortfallReason } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { AmountInput } from "@/components/domain/amount-input";
import { ShortfallReasonSelect } from "@/components/domain/selects";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, LabelledField } from "@/components/ui/field";
import { FormActions } from "@/components/ui/form-actions";
import { Notice } from "@/components/ui/page";
import { translateMessage } from "@/lib/messages";
import { RetentionFields } from "@/features/today/card/retention-fields";
import { TakingsCostFields } from "@/features/today/card/takings-cost-fields";
import type { EntrySlip } from "@/features/today/card/use-entry-form";

/**
 * The slip's form: a figure other than the target, or a day with no takings,
 * with the reason and the note either may owe.
 *
 * A form, not a group of fields with a button: the amount is typed on a
 * phone's numeric keyboard, whose "done" key submits a form and does nothing
 * to a div. Save is the submit, so Enter saves too; Cancel says it is a plain
 * button, or Enter would have dismissed the entry.
 *
 * Draws what `useEntryForm` holds and nothing of its own: its fields have to
 * survive the settled row taking its place while an entry is in flight.
 */
export function EntryForm({
  slip,
  dailyTarget,
  money,
}: {
  slip: EntrySlip;
  dailyTarget: number;
  /** An amount as text, as the card prints it. */
  money: (minorUnits: number) => string;
}) {
  const t = useTranslations();

  return (
    <form
      ref={slip.formRef}
      className="mt-4 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        slip.save();
      }}
    >
      {slip.mode === "amount" ? (
        <LabelledField
          // With a retention open, the figure is everything handed over. With a
          // cost open, it is the notes in hand: the cost had already left them.
          label={
            slip.retention.open
              ? t("retention.total")
              : slip.cost.open
                ? t("takingsCost.handedOver")
                : t("today.amountCollected")
          }
          hint={t("today.targetIs", { amount: money(dailyTarget) })}
          error={slip.amountRefusal ? translateMessage(t, slip.amountRefusal) : undefined}
          render={(control) => (
            <AmountInput
              {...control}
              data-testid="amount"
              value={slip.amount}
              autoFocus
              className="text-lg"
              onChange={(event) => slip.typeAmount(event.target.value)}
            />
          )}
        />
      ) : null}

      {slip.mode === "amount" && !slip.cost.open ? (
        <RetentionFields slip={slip} money={money} />
      ) : null}

      {slip.mode === "amount" && !slip.retention.open ? (
        <TakingsCostFields
          open={slip.cost.open}
          onOpen={() => slip.cost.setOpen(true)}
          onClose={() => slip.cost.setOpen(false)}
          amount={slip.cost.amount}
          onAmount={slip.cost.type}
          category={slip.cost.category}
          onCategory={slip.cost.setCategory}
          description={slip.cost.description}
          onDescription={slip.cost.setDescription}
          error={
            slip.cost.refusal
              ? translateMessage(t, slip.cost.refusal.key, slip.cost.refusal.params)
              : undefined
          }
          readBack={
            slip.cost.readBack
              ? t("takingsCost.readBack", {
                  earned: money(slip.cost.readBack.earned),
                  cost: money(slip.cost.readBack.cost),
                  category: enumLabel(t, "expenseCategory", slip.cost.category),
                })
              : undefined
          }
        />
      ) : null}

      {slip.mode === "none" || slip.needsReason ? (
        <LabelledField
          label={slip.mode === "none" ? t("today.reasonRequiredNone") : t("today.reasonRequired")}
          hint={t("today.reasonHelp")}
          error={slip.reasonMissing ? t("common.requiredField") : undefined}
          render={(control) => (
            <ShortfallReasonSelect
              {...control}
              withTakings={slip.mode !== "none"}
              data-testid="reason"
              value={slip.reason}
              onChange={(event) => slip.setReason(event.target.value as ShortfallReason | "")}
            />
          )}
        />
      ) : null}

      {slip.arrearsOffer > 0 ? (
        <Checkbox
          data-testid="driver-owes"
          label={t("today.driverOwes", { amount: money(slip.arrearsOffer) })}
          hint={t("today.driverOwesHint")}
          checked={slip.owesArrears}
          onChange={(event) => slip.setOwesArrears(event.target.checked)}
        />
      ) : null}

      <LabelledField
        label={t("field.note")}
        hint={t("today.noteHelp")}
        error={slip.noteMissing ? t("validation.otherNeedsNote") : undefined}
        render={(control) => (
          <Input
            {...control}
            data-testid="note"
            value={slip.note}
            maxLength={500}
            onChange={(event) => slip.setNote(event.target.value)}
          />
        )}
      />

      {slip.confirming ? (
        <Notice tone="warning" role="alert">
          {t("today.confirmHighAmount", {
            amount: money(slip.typedAmount),
            target: money(dailyTarget),
          })}
        </Notice>
      ) : null}

      <FormActions variant="inline">
        <Button type="submit" data-testid="save" busy={slip.busy}>
          {slip.confirming
            ? t("today.confirmAmount", { amount: money(slip.typedAmount) })
            : t("common.save")}
        </Button>
        <Button type="button" variant="ghost" onClick={slip.close}>
          {t("common.cancel")}
        </Button>
      </FormActions>
    </form>
  );
}
