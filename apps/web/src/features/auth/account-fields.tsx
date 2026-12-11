"use client";

import { useTranslations } from "next-intl";
import { PASSWORD_MIN_LENGTH } from "@mtm/domain";
import { Input, LabelledField } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { fieldMessage } from "@/lib/messages";

/**
 * A person's own account, as they open it: their name, their address, the
 * handle they will type, and a password nobody else has seen. Shared by the
 * signup, where the address is required, and the invitation, where it is not.
 * An account signs in with either, so the one the other leaves optional is
 * required: a signup's handle is a choice — the address already signs in —
 * and an invitation without an address needs its handle.
 */
export function AccountFields({
  errors,
  emailRequired,
}: {
  errors: Record<string, string>;
  emailRequired: boolean;
}) {
  const t = useTranslations();
  return (
    <>
      <LabelledField
        label={t("marketing.signupName")}
        error={fieldMessage(t, errors, "name")}
        render={(control) => (
          <Input {...control} name="name" required maxLength={120} autoComplete="name" />
        )}
      />
      <LabelledField
        label={
          emailRequired
            ? t("marketing.signupEmail")
            : t("common.optional", { label: t("marketing.signupEmail") })
        }
        hint={emailRequired ? t("marketing.signupEmailHint") : t("invitations.emailHint")}
        error={fieldMessage(t, errors, "email")}
        render={(control) => (
          <Input
            {...control}
            name="email"
            type="email"
            required={emailRequired}
            autoComplete="email"
          />
        )}
      />
      <LabelledField
        label={
          emailRequired
            ? t("common.optional", { label: t("marketing.signupUsername") })
            : t("marketing.signupUsername")
        }
        hint={emailRequired ? t("marketing.signupUsernameHint") : t("settings.identifierHelp")}
        error={fieldMessage(t, errors, "username")}
        render={(control) => (
          <Input
            {...control}
            name="username"
            required={!emailRequired}
            maxLength={40}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
          />
        )}
      />
      <LabelledField
        label={t("marketing.signupPassword")}
        hint={t("auth.passwordRule", { min: PASSWORD_MIN_LENGTH })}
        error={fieldMessage(t, errors, "password", { min: PASSWORD_MIN_LENGTH })}
        render={(control) => (
          <PasswordInput
            {...control}
            name="password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoComplete="new-password"
          />
        )}
      />
    </>
  );
}
