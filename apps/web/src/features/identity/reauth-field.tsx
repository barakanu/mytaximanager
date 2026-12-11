"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { REAUTH_WINDOW_MINUTES } from "@mtm/domain";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { Input, LabelledField } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { runWebAuthnCeremony } from "@/features/auth/webauthn-ceremony";
import { stepUpTotp } from "@/features/auth/totp-client";
import { useStepUpFactors } from "@/features/identity/use-step-up-factors";
import { translateMessage } from "@/lib/messages";

/**
 * Fresh proof before an act that cannot be undone: password, passkey, or TOTP.
 *
 * `confirmed` says the page was rendered within the few minutes a step-up on
 * this session still covers; the field is then left out. A passkey or TOTP
 * confirmation refreshes the page so the server sees the stamped window.
 */
export function ReauthField({
  errors,
  params,
  confirmed,
}: {
  errors: Record<string, string>;
  params?: Record<string, string | number> | undefined;
  confirmed: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const factors = useStepUpFactors();
  const error = errors.currentPassword;
  const [totpCode, setTotpCode] = useState("");
  const [stepUpError, setStepUpError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (confirmed && !error) {
    return (
      <p className="text-ink-faint flex items-center gap-2 text-xs" data-testid="reauth-confirmed">
        <Icon name="check" size="1.05em" className="text-positive" />
        {t("auth.reauthConfirmed", { minutes: REAUTH_WINDOW_MINUTES })}
      </p>
    );
  }

  function withPasskey() {
    setStepUpError(null);
    start(async () => {
      const result = await runWebAuthnCeremony("step-up");
      if (!result.ok) {
        setStepUpError(result.errorKey);
        return;
      }
      router.refresh();
    });
  }

  function withTotp() {
    setStepUpError(null);
    start(async () => {
      const result = await stepUpTotp(totpCode);
      if (!result.ok) {
        setStepUpError(result.errorKey);
        return;
      }
      setTotpCode("");
      router.refresh();
    });
  }

  const showFactors = factors.passkey || factors.totp;

  return (
    <div className="flex flex-col gap-3" data-testid="reauth-field">
      <LabelledField
        label={t("auth.reauthLabel")}
        hint={t("auth.reauthHelp", { minutes: REAUTH_WINDOW_MINUTES })}
        error={error ? translateMessage(t, error, params, locale) : undefined}
        render={(control) => (
          <PasswordInput
            {...control}
            name="currentPassword"
            autoComplete="current-password"
            required={!showFactors}
            data-testid="reauth-password"
          />
        )}
      />

      {showFactors ? (
        <div className="flex flex-col gap-2">
          <p className="text-ink-faint text-xs">{t("auth.reauthOrFactor")}</p>
          {factors.passkey ? (
            <Button
              type="button"
              variant="secondary"
              onClick={withPasskey}
              disabled={pending}
              data-testid="reauth-passkey"
            >
              {t("auth.reauthWithPasskey")}
            </Button>
          ) : null}
          {factors.totp ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <LabelledField
                className="min-w-0 flex-1"
                label={t("auth.totpCodeLabel")}
                render={(control) => (
                  <Input
                    {...control}
                    name="stepUpTotp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9 ]*"
                    maxLength={8}
                    value={totpCode}
                    onChange={(event) => setTotpCode(event.target.value)}
                    data-testid="reauth-totp"
                    className="tracking-widest"
                  />
                )}
              />
              <Button
                type="button"
                variant="secondary"
                onClick={withTotp}
                disabled={pending || totpCode.replace(/\s+/gu, "").length !== 6}
                data-testid="reauth-totp-submit"
              >
                {t("auth.reauthWithTotp")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {stepUpError ? <FormAlert>{translateMessage(t, stepUpError)}</FormAlert> : null}
    </div>
  );
}
