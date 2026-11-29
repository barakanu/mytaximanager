"use client";

import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { signIn } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Input, LabelledField } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { PasswordInput } from "@/components/ui/password-input";
import { TextLink } from "@/components/ui/text-link";
import type { FormState } from "@/lib/form-action";
import { translateMessage } from "@/lib/messages";
import { submitKeepingFields } from "@/lib/submit-keeping-fields";

/**
 * Signing in with the password.
 *
 * A refusal leaves both fields as they were: the identifier, which was almost
 * certainly right, and the password, which the toggle beside it lets the
 * person look at rather than retype blind. The refusal takes focus, so it is
 * read out and scrolled to on a phone whose keyboard covered it.
 */
export function SignInForm({ next }: { next?: string | null }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<FormState, FormData>(signIn, {});
  const alertRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state.errorKey) alertRef.current?.focus();
  }, [state]);

  return (
    <form
      action={dispatch}
      onSubmit={submitKeepingFields(dispatch)}
      className="flex flex-col gap-4"
    >
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <LabelledField
        label={t("auth.identifier")}
        render={(control) => (
          <Input
            {...control}
            name="identifier"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            autoFocus
          />
        )}
      />
      <LabelledField
        label={t("auth.password")}
        render={(control) => (
          <PasswordInput {...control} name="password" autoComplete="current-password" required />
        )}
      />

      {state.errorKey ? (
        <FormAlert ref={alertRef}>
          {translateMessage(t, state.errorKey, state.params, locale)}
        </FormAlert>
      ) : null}

      <Button type="submit" size="lg" block busy={pending} className="mt-2">
        {pending ? t("auth.signingIn") : t("auth.signIn")}
      </Button>

      {/* A link goes to the account's address; an account without one asks
          its manager, which the next page says. */}
      <p className="text-center text-sm">
        <TextLink href="/forgot-password" data-testid="forgot-password-link">
          {t("auth.forgotPassword")}
        </TextLink>
      </p>
    </form>
  );
}
