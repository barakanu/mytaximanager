"use client";

import { useTranslations } from "next-intl";
import { PASSWORD_MIN_LENGTH } from "@mtm/domain";
import { updatePassword } from "@/app/actions/security";
import { RecordForm } from "@/components/domain/record-form";
import { LabelledField } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Notice } from "@/components/ui/page";
import { fieldMessage } from "@/lib/messages";

/**
 * Changing one's own password.
 *
 * What it costs is said before the fields, not discovered on the sign-in page
 * afterwards: every session closes, this one included, and the unlock code
 * goes with them (`updatePassword`).
 */
export function PasswordForm() {
  const t = useTranslations();
  return (
    <RecordForm
      action={updatePassword}
      submitLabel={t("auth.changePassword")}
      resetOnSuccess={false}
    >
      {(fieldErrors) => (
        <div className="grid gap-4">
          <Notice tone="info">{t("auth.changePasswordHelp")}</Notice>
          <LabelledField
            label={t("auth.currentPassword")}
            error={fieldMessage(t, fieldErrors, "current")}
            render={(control) => (
              <PasswordInput {...control} name="current" autoComplete="current-password" required />
            )}
          />
          <LabelledField
            label={t("auth.newPassword")}
            hint={t("auth.passwordHelp", { passwordMinLength: PASSWORD_MIN_LENGTH })}
            error={fieldMessage(t, fieldErrors, "next")}
            render={(control) => (
              <PasswordInput {...control} name="next" autoComplete="new-password" required />
            )}
          />
          <LabelledField
            label={t("auth.confirmPassword")}
            error={fieldMessage(t, fieldErrors, "confirmation")}
            render={(control) => (
              <PasswordInput
                {...control}
                name="confirmation"
                autoComplete="new-password"
                required
              />
            )}
          />
        </div>
      )}
    </RecordForm>
  );
}
