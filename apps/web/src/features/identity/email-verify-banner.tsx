"use client";

import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { resendEmailVerification } from "@/app/actions/email-verification";
import { PendingSubmit } from "@/components/ui/action-form";
import { FormAlert } from "@/components/ui/form-alert";
import { Notice } from "@/components/ui/page";
import type { FormState } from "@/lib/form-action";
import { translateMessage } from "@/lib/messages";

/** Asks again for the proof link, until the address is confirmed. */
export function EmailVerifyBanner() {
  const t = useTranslations("auth");
  const messages = useTranslations();
  const locale = useLocale();
  const [state, dispatch] = useActionState<FormState, FormData>(resendEmailVerification, {});
  return (
    <Notice tone="info" testId="email-verify-banner" className="mb-4">
      <form action={dispatch} className="flex flex-col gap-2">
        <span>{state.ok ? t("emailVerifySent") : t("emailVerifyBanner")}</span>
        {state.errorKey ? (
          <FormAlert>{translateMessage(messages, state.errorKey, state.params, locale)}</FormAlert>
        ) : null}
        {state.ok ? null : (
          <PendingSubmit size="sm" variant="secondary" className="self-start">
            {t("emailVerifyResend")}
          </PendingSubmit>
        )}
      </form>
    </Notice>
  );
}
