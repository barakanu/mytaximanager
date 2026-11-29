"use client";

import { useTranslations } from "next-intl";
import { PIN_MAX_DIGITS, PIN_MIN_DIGITS, PIN_PATTERN } from "@mtm/domain";
import { removeUnlockCode, setUnlockCode } from "@/app/actions/security";
import { RecordForm } from "@/components/domain/record-form";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";
import { FormGrid, LabelledField } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Notice } from "@/components/ui/page";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { ReauthField } from "@/features/identity/reauth-field";
import { fieldMessage } from "@/lib/messages";

/**
 * Setting, replacing or removing the unlock code.
 *
 * Setting it from a browser is what makes that browser one the code opens: the
 * two facts are established together because separating them would mean a code
 * that unlocks nothing, or a trusted device with no code to prove anybody is
 * there. A step-up (`ReauthField`) is required — a borrowed unlocked phone
 * must not create a lasting way back in.
 */
export function UnlockCodeForm({
  hasPin,
  reauthConfirmed,
}: {
  hasPin: boolean;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();

  return (
    <div className="flex flex-col gap-4">
      {hasPin ? (
        <div className="rounded-control bg-positive-soft flex flex-wrap items-center gap-3 px-4 py-3">
          <p className="text-positive min-w-40 flex-1 text-sm">{t("auth.pinActive")}</p>
          <ActionForm action={removeUnlockCode} className="flex flex-col gap-2">
            <ReauthField errors={{}} confirmed={reauthConfirmed} />
            <PendingSubmit variant="ghost" size="sm" data-testid="remove-pin">
              {t("auth.pinRemove")}
            </PendingSubmit>
          </ActionForm>
        </div>
      ) : null}

      <LazyDisclosure
        summary={hasPin ? t("auth.pinReplace") : t("auth.pinSetUp")}
        icon="settings"
        testId="unlock-code-disclosure"
      >
        <RecordForm action={setUnlockCode} submitLabel={t("auth.pinSetUp")} testId="unlock-code">
          {(errors, params) => (
            <FormGrid>
              <div className="sm:col-span-2">
                <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
              </div>
              <LabelledField
                label={t("auth.pinNew")}
                hint={t("validation.pinFormat", {
                  pinMinDigits: PIN_MIN_DIGITS,
                  pinMaxDigits: PIN_MAX_DIGITS,
                })}
                error={fieldMessage(t, errors, "pin")}
                render={(control) => (
                  <PasswordInput
                    {...control}
                    name="pin"
                    inputMode="numeric"
                    autoComplete="off"
                    pattern={PIN_PATTERN}
                    minLength={PIN_MIN_DIGITS}
                    maxLength={PIN_MAX_DIGITS}
                    required
                    className="tracking-[0.3em]"
                    data-testid="pin-new"
                  />
                )}
              />
              <LabelledField
                label={t("auth.pinConfirm")}
                error={fieldMessage(t, errors, "confirmation")}
                render={(control) => (
                  <PasswordInput
                    {...control}
                    name="confirmation"
                    inputMode="numeric"
                    autoComplete="off"
                    pattern={PIN_PATTERN}
                    minLength={PIN_MIN_DIGITS}
                    maxLength={PIN_MAX_DIGITS}
                    required
                    className="tracking-[0.3em]"
                    data-testid="pin-confirm"
                  />
                )}
              />
              {hasPin ? (
                <Notice tone="info" className="sm:col-span-2">
                  {t("auth.pinRemoveHelp")}
                </Notice>
              ) : null}
            </FormGrid>
          )}
        </RecordForm>
      </LazyDisclosure>
    </div>
  );
}
