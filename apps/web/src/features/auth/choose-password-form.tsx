"use client";

import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { PASSWORD_MIN_LENGTH } from "@mtm/domain";
import { chooseOwnPassword } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { LabelledField } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { PasswordInput } from "@/components/ui/password-input";
import type { FormState } from "@/lib/form-action";
import { fieldMessage, translateMessage } from "@/lib/messages";
import { submitKeepingFields } from "@/lib/submit-keeping-fields";

/**
 * Choosing one's own password in place of one that must not stay.
 *
 * A temporary password was issued; a password of the holder's own was found
 * too easy to guess. `issued` says which, and the label follows. Three
 * passwords typed on a phone, and a refusal of any one of them used to empty
 * all three. They stay; the field that was refused is marked, and takes focus
 * so the keyboard opens on it.
 */
export function ChoosePasswordForm({ issued }: { readonly issued: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<FormState, FormData>(chooseOwnPassword, {});
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const errors = state.fieldErrors ?? {};

  useEffect(() => {
    if (Object.keys(state.fieldErrors ?? {}).length === 0 && !state.errorKey) return;
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (invalid ?? alertRef.current)?.focus();
  }, [state]);

  return (
    <form
      ref={formRef}
      action={dispatch}
      onSubmit={submitKeepingFields(dispatch)}
      className="flex flex-col gap-4"
    >
      <LabelledField
        label={issued ? t("auth.temporaryPassword") : t("auth.currentPassword")}
        error={fieldMessage(t, errors, "current")}
        render={(control) => (
          <PasswordInput
            {...control}
            name="current"
            autoComplete="current-password"
            autoCapitalize="none"
            spellCheck={false}
            required
            autoFocus
            data-testid="temporary-password-input"
          />
        )}
      />
      <LabelledField
        label={t("auth.newPassword")}
        hint={t("auth.passwordHelp", { passwordMinLength: PASSWORD_MIN_LENGTH })}
        error={fieldMessage(t, errors, "next")}
        render={(control) => (
          <PasswordInput
            {...control}
            name="next"
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            required
            data-testid="new-password"
          />
        )}
      />
      <LabelledField
        label={t("auth.confirmPassword")}
        error={fieldMessage(t, errors, "confirmation")}
        render={(control) => (
          <PasswordInput
            {...control}
            name="confirmation"
            autoComplete="new-password"
            required
            data-testid="confirm-password"
          />
        )}
      />

      {state.errorKey ? (
        <FormAlert ref={alertRef}>
          {translateMessage(t, state.errorKey, state.params, locale)}
        </FormAlert>
      ) : null}

      <Button
        type="submit"
        size="lg"
        block
        busy={pending}
        className="mt-2"
        data-testid="choose-password"
      >
        {t("auth.forcedChangeSubmit")}
      </Button>
    </form>
  );
}
