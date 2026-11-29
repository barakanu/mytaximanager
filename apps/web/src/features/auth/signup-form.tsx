"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { signup } from "@/app/actions/signup";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import type { FormState } from "@/lib/form-action";
import { translateMessage } from "@/lib/messages";
import { submitKeepingFields } from "@/lib/submit-keeping-fields";
import { FleetChoiceFields } from "@/features/fleet/fleet-choice-fields";
import { AccountFields } from "@/features/auth/account-fields";

/**
 * Opening a fleet: the fleet's choices, then the manager's own account. The
 * address is asked for, because it is how a forgotten password comes back.
 */
export function SignupForm() {
  const t = useTranslations();
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<FormState, FormData>(signup, {});
  const alertRef = useRef<HTMLParagraphElement>(null);
  const errors = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.errorKey || state.fieldErrors) alertRef.current?.focus();
  }, [state]);

  return (
    <form
      action={dispatch}
      onSubmit={submitKeepingFields(dispatch)}
      className="flex flex-col gap-4"
      data-testid="signup"
    >
      {/* Two groups under their names: nine fields in one column read as
          one long form, where they are two short ones — the books', then
          the person's who opens them. */}
      <fieldset className="flex min-w-0 flex-col gap-4">
        <legend className="text-ink-muted mb-3 text-sm font-medium">
          {t("marketing.signupFleetGroup")}
        </legend>
        <FleetChoiceFields errors={errors} />
        <p className="text-ink-muted text-sm">{t("marketing.signupTermsHint")}</p>
      </fieldset>
      <fieldset className="mt-4 flex min-w-0 flex-col gap-4">
        <legend className="text-ink-muted mb-3 text-sm font-medium">
          {t("marketing.signupAccountGroup")}
        </legend>
        <AccountFields errors={errors} emailRequired />
      </fieldset>

      <label className="text-ink-muted flex min-h-11 items-start gap-3 text-sm leading-snug">
        <input
          type="checkbox"
          name="acceptTerms"
          value="1"
          required
          className="border-hairline mt-1 size-4 shrink-0 rounded"
        />
        <span>
          {t.rich("marketing.signupAcceptTerms", {
            terms: (chunks) => (
              <Link
                href="/terms"
                className="text-ink inline-flex min-h-11 items-center underline-offset-2 hover:underline"
              >
                {chunks}
              </Link>
            ),
            privacy: (chunks) => (
              <Link
                href="/privacy"
                className="text-ink inline-flex min-h-11 items-center underline-offset-2 hover:underline"
              >
                {chunks}
              </Link>
            ),
          })}
        </span>
      </label>

      {state.errorKey ? (
        <FormAlert ref={alertRef}>
          {translateMessage(t, state.errorKey, state.params, locale)}
        </FormAlert>
      ) : null}

      <Button type="submit" size="lg" block busy={pending} className="mt-2">
        {t("marketing.signupSubmit")}
      </Button>
    </form>
  );
}
