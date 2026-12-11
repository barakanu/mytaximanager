"use client";

import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { PASSWORD_MIN_LENGTH } from "@mtm/domain";
import { askPasswordReset, chooseNewPassword } from "@/app/actions/recovery";
import { Button } from "@/components/ui/button";
import { Input, LabelledField } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { Notice } from "@/components/ui/page";
import { PasswordInput } from "@/components/ui/password-input";
import type { FormState } from "@/lib/form-action";
import { fieldMessage, translateMessage } from "@/lib/messages";

/**
 * "I forgot": the identifier, then the same answer whatever it named — a
 * link has gone to the account's address if there is one. Nothing on this
 * screen says whether an account exists.
 */
export function ForgotPasswordForm() {
  const t = useTranslations();
  const [state, dispatch, pending] = useActionState<FormState, FormData>(askPasswordReset, {});

  if (state.ok) {
    return (
      <Notice tone="positive" role="status" testId="reset-sent">
        {t("auth.resetSent")}
      </Notice>
    );
  }
  return (
    <form action={dispatch} className="flex flex-col gap-4" data-testid="forgot-password">
      <LabelledField
        label={t("auth.identifier")}
        error={fieldMessage(t, state.fieldErrors ?? {}, "identifier")}
        render={(control) => (
          <Input
            {...control}
            name="identifier"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            autoFocus
          />
        )}
      />
      <RefusalAndSubmit state={state} pending={pending} label={t("auth.resetSend")} />
    </form>
  );
}

/** A new password, chosen through the link. */
export function ResetPasswordForm({ token }: { token: string }) {
  const t = useTranslations();
  const [state, dispatch, pending] = useActionState<FormState, FormData>(chooseNewPassword, {});

  return (
    <form action={dispatch} className="flex flex-col gap-4" data-testid="reset-password">
      <input type="hidden" name="token" value={token} />
      <LabelledField
        label={t("auth.newPassword")}
        hint={t("auth.passwordRule", { min: PASSWORD_MIN_LENGTH })}
        error={fieldMessage(t, state.fieldErrors ?? {}, "password", { min: PASSWORD_MIN_LENGTH })}
        render={(control) => (
          <PasswordInput
            {...control}
            name="password"
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            required
            autoFocus
          />
        )}
      />
      <RefusalAndSubmit state={state} pending={pending} label={t("auth.resetChoose")} />
    </form>
  );
}

/** The refusal, focused so it is read out, above the one button of the form. */
function RefusalAndSubmit({
  state,
  pending,
  label,
}: {
  state: FormState;
  pending: boolean;
  label: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const alertRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.errorKey) alertRef.current?.focus();
  }, [state]);
  return (
    <>
      {state.errorKey ? (
        <FormAlert ref={alertRef}>
          {translateMessage(t, state.errorKey, state.params, locale)}
        </FormAlert>
      ) : null}
      <Button type="submit" size="lg" block busy={pending}>
        {label}
      </Button>
    </>
  );
}
