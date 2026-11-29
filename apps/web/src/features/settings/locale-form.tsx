"use client";

import { useTranslations } from "next-intl";
import { LOCALES, LOCALE_LABELS, type Locale } from "@mtm/platform/i18n";
import { updateLocale } from "@/app/actions/account";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";
import { LabelledField, Select } from "@/components/ui/field";

/**
 * Choosing the language.
 *
 * Submits on change for anyone with JavaScript, and still carries a submit
 * button for anyone without: a select whose only way to take effect is an
 * event handler is a setting that cannot be changed on a device where the
 * bundle has not arrived — which is the device this application is for.
 */
export function LocaleForm({ current }: { current: Locale }) {
  const t = useTranslations("field");
  const common = useTranslations("common");

  // Where the choice applies is the card's own line above the form.
  return (
    <ActionForm action={updateLocale}>
      <div className="flex flex-wrap items-end gap-3">
        <LabelledField
          label={t("locale")}
          hint={t("localeHint")}
          className="min-w-48 flex-1"
          render={(control) => (
            <Select
              {...control}
              name="locale"
              defaultValue={current}
              onChange={(event) => event.currentTarget.form?.requestSubmit()}
            >
              {LOCALES.map((locale) => (
                <option key={locale} value={locale}>
                  {LOCALE_LABELS[locale]}
                </option>
              ))}
            </Select>
          )}
        />
        <PendingSubmit variant="secondary">{common("apply")}</PendingSubmit>
      </div>
    </ActionForm>
  );
}
