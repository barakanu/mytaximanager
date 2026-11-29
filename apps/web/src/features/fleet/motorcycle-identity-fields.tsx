import { useTranslations } from "next-intl";
import { Input, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * What a motorcycle is: its fleet number, make, model and plate — the first
 * four fields of the form that adds one and of the form that corrects one.
 *
 * `motorcycle` fills them with what is stored; absent, the number offered is
 * `nextNumber` and the rest is empty. No `"use client"`: the fields follow the
 * form that renders them.
 */
export function MotorcycleIdentityFields({
  errors,
  motorcycle,
  nextNumber,
}: {
  errors: Record<string, string>;
  motorcycle?: {
    readonly number: number;
    readonly make: string;
    readonly model: string | null;
    readonly plate: string | null;
  };
  nextNumber?: number;
}) {
  const t = useTranslations();
  return (
    <>
      <LabelledField
        label={t("field.number")}
        error={fieldMessage(t, errors, "number")}
        render={(control) => (
          <Input
            {...control}
            name="number"
            type="number"
            min={1}
            // The schema stops at 999, and a field with a floor and no
            // ceiling let the browser wave through a number only the
            // server would refuse.
            max={999}
            defaultValue={motorcycle?.number ?? nextNumber}
            required
          />
        )}
      />
      <LabelledField
        label={t("field.make")}
        error={fieldMessage(t, errors, "make")}
        render={(control) => (
          <Input
            {...control}
            name="make"
            defaultValue={motorcycle?.make}
            required
            maxLength={200}
          />
        )}
      />
      {/* Both were editable only after the motorcycle existed, so a new one
          was always registered without its model or its plate and then
          immediately edited to add them. And the model was once left out of
          the correction form while the server takes the whole record: every
          save of any other field erased it. */}
      <LabelledField
        label={t("common.optional", { label: t("field.model") })}
        render={(control) => (
          <Input
            {...control}
            name="model"
            defaultValue={motorcycle ? (motorcycle.model ?? "") : undefined}
            maxLength={200}
          />
        )}
      />
      <LabelledField
        label={t("common.optional", { label: t("field.plate") })}
        render={(control) => (
          <Input
            {...control}
            name="plate"
            defaultValue={motorcycle ? (motorcycle.plate ?? "") : undefined}
            maxLength={200}
          />
        )}
      />
    </>
  );
}
