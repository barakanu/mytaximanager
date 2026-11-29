"use client";

import { useTranslations } from "next-intl";
import { openFleet, saveFleetProfile } from "@/app/actions/fleet-profile";
import { RecordForm } from "@/components/domain/record-form";
import { FormGrid, Input, LabelledField, Textarea } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";
import { ContactPhoneField, FleetChoiceFields } from "@/features/fleet/fleet-choice-fields";

/** The fleet's own name, how to reach it, and where invoices address it. */
export function FleetProfileForm({
  name,
  contactPhone,
  billingAddress,
  from,
}: {
  name: string;
  contactPhone: string | null;
  billingAddress: string | null;
  /** Getting started or billing sent the manager here; save returns there. */
  from?: "setup" | "billing";
}) {
  const t = useTranslations();
  return (
    <RecordForm
      action={saveFleetProfile}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="fleet-profile"
    >
      {(errors) => (
        <FormGrid>
          {from ? <input type="hidden" name="from" value={from} /> : null}
          <LabelledField
            label={t("marketing.signupFleet")}
            error={fieldMessage(t, errors, "name")}
            render={(control) => (
              <Input {...control} name="name" required maxLength={120} defaultValue={name} />
            )}
          />
          <ContactPhoneField errors={errors} defaultValue={contactPhone ?? ""} />
          <LabelledField
            label={t("settings.billingAddress")}
            hint={t("settings.billingAddressHint")}
            error={fieldMessage(t, errors, "billingAddress")}
            render={(control) => (
              <Textarea
                {...control}
                name="billingAddress"
                rows={3}
                maxLength={500}
                defaultValue={billingAddress ?? ""}
                data-testid="billing-address"
              />
            )}
          />
        </FormGrid>
      )}
    </RecordForm>
  );
}

/** A second business: books of its own, a trial of its own. */
export function OpenFleetForm() {
  const t = useTranslations("settings");
  return (
    <RecordForm
      action={openFleet}
      submitLabel={t("fleetsOpen")}
      submitIcon="plus"
      testId="open-fleet"
    >
      {(errors) => (
        <FormGrid className="sm:grid-cols-1">
          <FleetChoiceFields errors={errors} />
        </FormGrid>
      )}
    </RecordForm>
  );
}
