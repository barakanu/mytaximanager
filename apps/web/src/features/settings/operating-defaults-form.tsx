"use client";

import { useTranslations } from "next-intl";
import { saveOperatingDefaults } from "@/app/actions/operation";
import { RecordForm } from "@/components/domain/record-form";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { AmountInput } from "@/components/domain/amount-input";
import { FormGrid, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * The two figures a new motorcycle inherits. They change no motorcycle already
 * in the fleet and no figure already recorded; the zone, the currency and the
 * peg have their own form (`OperatingStructureForm`), which says what each of
 * them moves.
 */
export function OperatingDefaultsForm({
  dailyTarget,
  maintenanceShare,
  suggestedReason,
  fromSetup = false,
}: {
  dailyTarget: number;
  maintenanceShare: number;
  /** The why already known — setting a new fleet up — offered in the reason field. */
  suggestedReason?: string | undefined;
  /** Opened from getting started: the save returns to the checklist. */
  fromSetup?: boolean;
}) {
  const t = useTranslations();

  return (
    <RecordForm
      action={saveOperatingDefaults}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
    >
      {(errors) => (
        <FormGrid>
          {fromSetup ? <input type="hidden" name="from" value="setup" /> : null}
          <LabelledField
            label={t("field.defaultDailyTarget")}
            error={fieldMessage(t, errors, "defaultDailyTarget")}
            render={(control) => (
              <AmountInput
                {...control}
                name="defaultDailyTarget"
                defaultMinor={dailyTarget}
                required
                data-testid="default-daily-target"
              />
            )}
          />

          <LabelledField
            label={t("field.defaultMaintenanceShare")}
            hint={t("motorcycle.maintenanceShareHelp")}
            error={fieldMessage(t, errors, "defaultMaintenanceShare")}
            render={(control) => (
              <AmountInput
                {...control}
                name="defaultMaintenanceShare"
                defaultMinor={maintenanceShare}
                required
                data-testid="default-maintenance-share"
              />
            )}
          />
          <ChangeReasonField error={errors.reason} defaultValue={suggestedReason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}
