"use client";

import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { PIN_MAX_DIGITS, PIN_MIN_DIGITS, PIN_PATTERN } from "@mtm/domain";
import { forgetDeviceFromSignIn, unlock } from "@/app/actions/auth";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Input, LabelledField } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { TextLink } from "@/components/ui/text-link";
import type { FormState } from "@/lib/form-action";
import { translateMessage } from "@/lib/messages";
import { submitKeepingFields } from "@/lib/submit-keeping-fields";

/**
 * The screen a returning manager sees on their own phone.
 *
 * `inputMode="numeric"` rather than `type="number"`: the numeric keypad without
 * the spinner, the leading zero, or a browser helpfully "correcting" the value.
 * `type="password"` so the code is not readable over a shoulder in a market.
 * `autoComplete="off"`, not `one-time-code`: the code is not sent by message,
 * and a keyboard offering to read one from the messages was a keyboard
 * waiting for something that never comes. The keyboard's action key says "go".
 *
 * Two ways out, kept apart because they do different things. "Use my password"
 * is a link to the password form and nothing more: the device stays trusted,
 * and the code works again next time — it is for the manager whose thumb is
 * in the wrong place, or who lends the phone for a minute. "Forget this device"
 * is the one that removes the code from this browser; it used to hide behind
 * the first wording, and a manager who only wanted the password form once
 * found the code gone the next morning.
 */
export function UnlockForm() {
  const t = useTranslations();
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<FormState, FormData>(unlock, {});
  const pinRef = useRef<HTMLInputElement>(null);

  // A refused code is emptied here, on purpose, rather than by React's reset
  // of the whole form: four digits are retyped whole, and the field is left
  // focused and ready for them.
  useEffect(() => {
    if (!state.errorKey || !pinRef.current) return;
    pinRef.current.value = "";
    pinRef.current.focus();
  }, [state]);

  return (
    <div className="flex flex-col gap-6">
      <form
        action={dispatch}
        onSubmit={submitKeepingFields(dispatch)}
        className="flex flex-col gap-4"
      >
        <LabelledField
          label={t("auth.pinTitle")}
          render={(control) => (
            <Input
              {...control}
              ref={pinRef}
              name="pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              enterKeyHint="go"
              pattern={PIN_PATTERN}
              minLength={PIN_MIN_DIGITS}
              maxLength={PIN_MAX_DIGITS}
              required
              autoFocus
              data-testid="pin"
              className="py-4 text-center text-xl tracking-[0.5em]"
            />
          )}
        />

        {/* No ref: the refused code's field takes focus, not the alert. */}
        {state.errorKey ? (
          <FormAlert>{translateMessage(t, state.errorKey, state.params, locale)}</FormAlert>
        ) : null}

        <Button type="submit" size="lg" block busy={pending} data-testid="unlock">
          {pending ? t("auth.signingIn") : t("auth.unlock")}
        </Button>
      </form>

      <div className="flex flex-col items-center gap-1 text-center text-sm">
        <p className="text-ink-faint flex flex-wrap items-center justify-center gap-x-2">
          {t("auth.notYou")}
          <TextLink href="/sign-in?password=1" data-testid="use-password">
            {t("auth.usePassword")}
          </TextLink>
        </p>
        <ActionForm action={forgetDeviceFromSignIn}>
          <PendingSubmit variant="ghost" size="sm" data-testid="forget-device">
            {t("auth.forgetDevice")}
          </PendingSubmit>
        </ActionForm>
      </div>
    </div>
  );
}
