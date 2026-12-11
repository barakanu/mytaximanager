"use client";

import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { sendProductFeedback } from "@/app/actions/feedback";
import { PendingSubmit } from "@/components/ui/action-form";
import { FormAlert } from "@/components/ui/form-alert";
import { LabelledField, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/page";
import type { FormState } from "@/lib/form-action";
import { fieldMessage, translateMessage } from "@/lib/messages";

/** A manager's note to the operator. One send, no thread. */
export function FeedbackForm() {
  const t = useTranslations("feedback");
  const messages = useTranslations();
  const locale = useLocale();
  const [state, dispatch] = useActionState<FormState, FormData>(sendProductFeedback, {});
  if (state.ok) {
    return (
      <Notice tone="positive" role="status" testId="feedback-sent">
        {t("sent")}
      </Notice>
    );
  }
  return (
    <form
      action={dispatch}
      className="flex flex-col gap-4"
      data-testid="feedback-form"
      id="feedback"
    >
      <LabelledField
        label={t("body")}
        error={fieldMessage(messages, state.fieldErrors ?? {}, "body")}
        render={(control) => (
          <Textarea {...control} name="body" required maxLength={2000} rows={5} />
        )}
      />
      {state.errorKey ? (
        <FormAlert>{translateMessage(messages, state.errorKey, state.params, locale)}</FormAlert>
      ) : null}
      <PendingSubmit className="self-start">{t("send")}</PendingSubmit>
    </form>
  );
}
