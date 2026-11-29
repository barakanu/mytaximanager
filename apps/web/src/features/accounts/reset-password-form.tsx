"use client";

import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { TEMPORARY_PASSWORD_LIFETIME_HOURS } from "@mtm/domain";
import { resetManagedAccountPassword } from "@/app/actions/accounts";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";
import type { TemporaryPasswordState } from "@/lib/form-action";
import { translateMessage } from "@/lib/messages";
import { submitKeepingFields } from "@/lib/submit-keeping-fields";
import { Inset } from "@/components/ui/inset";
import { ReauthField } from "@/features/identity/reauth-field";

/**
 * Giving someone a temporary password.
 *
 * Folded away and red, like the other actions that end somebody's sessions,
 * and not rendered until opened. Once the password comes back it replaces the
 * form: it is on screen for as long as this page stays open and is never
 * fetched again, so there is no second chance to read it — and no way to
 * recover one that was lost other than resetting again, which the help text
 * says.
 *
 * Not a `RecordForm`: its answer is a password to show, not an acknowledgement
 * to withdraw. It keeps the same two habits, though — the fields survive a
 * refusal, and the refused field takes focus — and the same alert.
 */
export function ResetPasswordForm({
  accountId,
  testId,
  reauthConfirmed,
}: {
  accountId: string;
  testId?: string;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<TemporaryPasswordState, FormData>(
    resetManagedAccountPassword,
    {},
  );
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state.temporaryPassword) return;
    if (Object.keys(state.fieldErrors ?? {}).length === 0 && !state.errorKey) return;
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (invalid ?? alertRef.current)?.focus();
  }, [state]);

  if (state.temporaryPassword) {
    return (
      <Inset tone="positive" role="status" className="mt-2 flex flex-col gap-2">
        <p className="text-positive text-sm font-medium">{t("settings.temporaryPasswordReady")}</p>
        <output
          data-testid="temporary-password"
          className="bg-surface-0 text-ink rounded-control px-3 py-2 font-mono text-lg tracking-wider select-all"
        >
          {state.temporaryPassword}
        </output>
        <p className="text-ink-muted text-xs">
          {t("settings.temporaryPasswordHelp", { hours: TEMPORARY_PASSWORD_LIFETIME_HOURS })}
        </p>
      </Inset>
    );
  }

  return (
    <LazyDisclosure
      summary={t("settings.resetPassword")}
      tone="danger"
      className="mt-1"
      {...(testId ? { testId: `${testId}-disclosure` } : {})}
    >
      <form
        ref={formRef}
        action={dispatch}
        onSubmit={submitKeepingFields(dispatch)}
        data-testid={testId}
        className="flex flex-col gap-3"
      >
        <input type="hidden" name="id" value={accountId} />
        <Notice tone="critical">{t("settings.resetPasswordHelp")}</Notice>
        <ReauthField
          errors={state.fieldErrors ?? {}}
          params={state.params ?? {}}
          confirmed={reauthConfirmed}
        />

        {state.errorKey ? (
          <FormAlert ref={alertRef}>
            {translateMessage(t, state.errorKey, state.params, locale)}
          </FormAlert>
        ) : null}

        <div>
          <Button type="submit" variant="danger" busy={pending}>
            {t("settings.resetPassword")}
          </Button>
        </div>
      </form>
    </LazyDisclosure>
  );
}
