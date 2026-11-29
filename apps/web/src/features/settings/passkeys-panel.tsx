"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { removePasskey } from "@/app/actions/security";
import { Joined } from "@/components/domain/row-parts";
import { RecordForm } from "@/components/domain/record-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { FormGrid } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";
import { translateMessage } from "@/lib/messages";
import { runWebAuthnCeremony } from "@/features/auth/webauthn-ceremony";
import { ReauthField } from "@/features/identity/reauth-field";

export interface PasskeyRow {
  readonly id: string;
  readonly label: string | null;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
}

/**
 * Passkeys on the security screen: list, add another, remove with a step-up.
 *
 * Adding reuses the WebAuthn registration routes a first enrollment uses.
 * Removing asks for a step-up — a stolen session alone must not drop
 * a key. The last key may go, which turns the second factor off, unless the
 * platform requires one.
 */
export function PasskeysPanel({
  credentials,
  required,
  hasTotp = false,
  reauthConfirmed,
}: {
  credentials: readonly PasskeyRow[];
  required: boolean;
  /** Another second factor is enrolled, so the last passkey may go. */
  hasTotp?: boolean;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const router = useRouter();
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, startAdd] = useTransition();

  function addPasskey() {
    setAddError(null);
    startAdd(async () => {
      const result = await runWebAuthnCeremony("register");
      if (!result.ok) {
        setAddError(result.errorKey);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3 pt-4" data-testid="passkeys-panel">
      <div className="flex flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <p className="text-ink text-sm font-medium">{t("auth.passkeysTitle")}</p>
          <Badge
            tone={credentials.length > 0 ? "positive" : "neutral"}
            icon={credentials.length > 0 ? "check" : undefined}
            testId="passkeys-status"
            data-status={credentials.length > 0 ? "on" : "off"}
          >
            {credentials.length > 0 ? t("auth.passkeysStatusOn") : t("auth.passkeysStatusOff")}
          </Badge>
        </span>
        <p className="text-ink-faint text-xs">
          {required ? t("auth.passkeysRequiredNote") : t("auth.passkeysHelp")}
        </p>
      </div>

      {credentials.length === 0 ? (
        <p className="text-ink-muted text-sm" data-testid="passkeys-empty">
          {t("auth.passkeysEmpty")}
        </p>
      ) : (
        <ul className="divide-line/60 flex flex-col divide-y">
          {credentials.map((credential) => (
            <li key={credential.id} className="flex flex-col gap-2 py-2" data-testid="passkey-row">
              <span className="flex min-w-0 items-center gap-2">
                <Icon name="device" size="1.05em" className="text-ink-faint shrink-0" />
                <span className="min-w-0">
                  <span className="text-ink-muted block truncate">
                    {credential.label?.trim() || t("auth.passkeyUnnamed")}
                  </span>
                  <span className="text-ink-faint block text-xs">
                    <Joined
                      parts={[
                        t("auth.passkeyCreated", {
                          date: format.dateTime(credential.createdAt, "instantNumeric"),
                        }),
                        t("settings.lastSeen", {
                          date: format.dateTime(credential.lastUsedAt, "instantNumeric"),
                        }),
                      ]}
                    />
                  </span>
                </span>
              </span>
              {required && credentials.length === 1 && !hasTotp ? (
                <p className="text-ink-faint text-xs" data-testid="passkey-last-kept">
                  {t("auth.passkeyLastKept")}
                </p>
              ) : (
                <LazyDisclosure
                  summary={t("auth.passkeyRemove")}
                  icon="signOut"
                  testId={`remove-passkey-${credential.id}`}
                >
                  <RecordForm
                    action={removePasskey}
                    submitLabel={t("auth.passkeyRemove")}
                    variant="danger"
                    testId={`remove-passkey-form-${credential.id}`}
                  >
                    {(errors, params) => (
                      <FormGrid>
                        <input type="hidden" name="id" value={credential.id} />
                        <Notice tone="info" className="sm:col-span-2">
                          {t("auth.passkeyRemoveHelp")}
                        </Notice>
                        <div className="sm:col-span-2">
                          <ReauthField
                            errors={errors}
                            params={params}
                            confirmed={reauthConfirmed}
                          />
                        </div>
                      </FormGrid>
                    )}
                  </RecordForm>
                </LazyDisclosure>
              )}
            </li>
          ))}
        </ul>
      )}

      {addError ? <FormAlert>{translateMessage(t, addError)}</FormAlert> : null}
      <Button
        type="button"
        variant="secondary"
        onClick={addPasskey}
        disabled={adding}
        data-testid="add-passkey"
        className="self-start"
      >
        {t("auth.passkeyAdd")}
      </Button>
    </div>
  );
}
