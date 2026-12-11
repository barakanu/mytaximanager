"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { TEMPORARY_PASSWORD_LIFETIME_HOURS } from "@mtm/domain";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, LabelledField, Textarea } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { Inset } from "@/components/ui/inset";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";
import type { OperatorActState } from "@/lib/form-action";
import { translateMessage } from "@/lib/messages";
import { submitKeepingFields } from "@/lib/submit-keeping-fields";
import { ReauthField } from "@/features/identity/reauth-field";

type OperatorAct = (state: OperatorActState, formData: FormData) => Promise<OperatorActState>;

/**
 * One act of the console's support desk or roster, folded away until opened:
 * what it does, the reason the operator must give, the password asked again
 * when the act hands an account over or ends its sessions, and the answer.
 *
 * A temporary password replaces the form and is never fetched again, like a
 * manager's reset; any other success says what happened in a sentence and
 * leaves the page re-rendered behind it. The fields survive a refusal, and
 * the refused field takes focus.
 */
export function OperatorActForm({
  action,
  summary,
  help,
  submit,
  accountId,
  tone = "default",
  reauth = null,
  identifier = false,
  option,
  testId,
}: {
  action: OperatorAct;
  summary: string;
  help: ReactNode;
  submit: string;
  /** The account the act is on; none for an act on the platform. */
  accountId?: string;
  tone?: "default" | "danger";
  /** Whether the operator's password was confirmed recently; null when the act does not ask. */
  reauth?: boolean | null;
  /** A handle-or-address field, for naming an account the page does not show. */
  identifier?: boolean;
  /** One checkbox the act reads, by its name and words. */
  option?: { readonly name: string; readonly label: string };
  testId: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<OperatorActState, FormData>(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const errors = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.ok) return;
    if (Object.keys(state.fieldErrors ?? {}).length === 0 && !state.errorKey) return;
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (invalid ?? alertRef.current)?.focus();
  }, [state]);

  if (state.temporaryPassword) {
    return (
      <Inset tone="positive" role="status" className="flex flex-col gap-2">
        <p className="text-positive text-sm font-medium">{t("settings.temporaryPasswordReady")}</p>
        <output
          data-testid={`${testId}-password`}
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
    <LazyDisclosure summary={summary} tone={tone} testId={`${testId}-disclosure`}>
      <form
        ref={formRef}
        action={dispatch}
        onSubmit={submitKeepingFields(dispatch)}
        data-testid={testId}
        className="flex flex-col gap-3"
      >
        {accountId ? <input type="hidden" name="accountId" value={accountId} /> : null}
        <Notice tone={tone === "danger" ? "critical" : "info"}>{help}</Notice>
        {identifier ? (
          <LabelledField
            label={t("admin.operatorIdentifier")}
            error={errors.identifier ? t(errors.identifier as "common.requiredField") : undefined}
            render={(props) => (
              <Input {...props} name="identifier" autoComplete="off" spellCheck={false} />
            )}
          />
        ) : null}
        <LabelledField
          label={t("admin.reason")}
          hint={t("admin.reasonHint")}
          error={errors.reason ? t(errors.reason as "common.requiredField") : undefined}
          render={(props) => <Textarea {...props} name="reason" rows={2} maxLength={500} />}
        />
        {option ? <Checkbox name={option.name} label={option.label} /> : null}
        {reauth === null ? null : (
          <ReauthField errors={errors} params={state.params} confirmed={reauth} />
        )}
        {state.errorKey ? (
          <FormAlert ref={alertRef}>
            {translateMessage(t, state.errorKey, state.params, locale)}
          </FormAlert>
        ) : null}
        {state.ok && state.notice ? (
          <Inset tone="positive" role="status" testId={`${testId}-notice`}>
            <p className="text-sm">{translateMessage(t, state.notice, state.params, locale)}</p>
          </Inset>
        ) : null}
        <div>
          <Button type="submit" variant={tone === "danger" ? "danger" : "secondary"} busy={pending}>
            {submit}
          </Button>
        </div>
      </form>
    </LazyDisclosure>
  );
}

/** One tap: a short mail to the operator, and what the relay said. */
export function TestMailForm({ action }: { action: OperatorAct }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<OperatorActState, FormData>(action, {});
  return (
    <form action={dispatch} data-testid="test-mail" className="flex flex-col gap-2">
      <div>
        <Button type="submit" variant="secondary" busy={pending}>
          {t("admin.testMail")}
        </Button>
      </div>
      {state.errorKey ? (
        <FormAlert>{translateMessage(t, state.errorKey, state.params, locale)}</FormAlert>
      ) : null}
      {state.ok && state.notice ? (
        <p role="status" className="text-sm" data-testid="test-mail-notice">
          {translateMessage(t, state.notice, state.params, locale)}
        </p>
      ) : null}
    </form>
  );
}
