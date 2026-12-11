"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { beginTotpSetup, confirmTotpEnrollment } from "@/features/auth/totp-client";
import { removeTotp } from "@/app/actions/security";
import { Joined } from "@/components/domain/row-parts";
import { RecordForm } from "@/components/domain/record-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";
import { translateMessage } from "@/lib/messages";
import { ReauthField } from "@/features/identity/reauth-field";

export interface TotpRow {
  readonly id: string;
  readonly label: string | null;
  readonly verifiedAt: Date;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
}

/**
 * TOTP on the security screen: enroll with QR + code, or remove with a step-up.
 */
export function TotpPanel({
  credential,
  required,
  hasPasskey,
  reauthConfirmed,
}: {
  credential: TotpRow | null;
  required: boolean;
  hasPasskey: boolean;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const router = useRouter();
  const [setup, setSetup] = useState<{
    secretBase32: string;
    qrSvg: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const canRemove = Boolean(credential) && !(required && !hasPasskey);

  function startEnrollment() {
    setError(null);
    start(async () => {
      const result = await beginTotpSetup();
      if (!result.ok) {
        setError(result.errorKey);
        return;
      }
      setSetup({ secretBase32: result.secretBase32, qrSvg: result.qrSvg });
    });
  }

  function confirm() {
    setError(null);
    start(async () => {
      const result = await confirmTotpEnrollment(code);
      if (!result.ok) {
        setError(result.errorKey);
        return;
      }
      setSetup(null);
      setCode("");
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3 pt-4" data-testid="totp-panel">
      <div className="flex flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <p className="text-ink text-sm font-medium">{t("auth.totpTitle")}</p>
          <Badge
            tone={credential ? "positive" : "neutral"}
            icon={credential ? "check" : undefined}
            testId="totp-status"
            data-status={credential ? "on" : "off"}
          >
            {credential ? t("auth.totpStatusOn") : t("auth.totpStatusOff")}
          </Badge>
        </span>
        <p className="text-ink-faint text-xs">
          {required ? t("auth.totpRequiredNote") : t("auth.totpHelp")}
        </p>
      </div>

      {credential ? (
        <div className="flex flex-col gap-2" data-testid="totp-row">
          <span className="text-ink-muted text-sm">
            {credential.label?.trim() || t("auth.totpUnnamed")}
          </span>
          <span className="text-ink-faint text-xs">
            <Joined
              parts={[
                t("auth.totpCreated", {
                  date: format.dateTime(credential.createdAt, "instantNumeric"),
                }),
                t("settings.lastSeen", {
                  date: format.dateTime(credential.lastUsedAt, "instantNumeric"),
                }),
              ]}
            />
          </span>
          {canRemove ? (
            <LazyDisclosure summary={t("auth.totpRemove")} icon="signOut" testId="remove-totp">
              <RecordForm
                action={removeTotp}
                submitLabel={t("auth.totpRemove")}
                variant="danger"
                testId="remove-totp-form"
              >
                {(errors, params) => (
                  <FormGrid>
                    <Notice tone="info" className="sm:col-span-2">
                      {t("auth.totpRemoveHelp")}
                    </Notice>
                    <div className="sm:col-span-2">
                      <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
                    </div>
                  </FormGrid>
                )}
              </RecordForm>
            </LazyDisclosure>
          ) : (
            <p className="text-ink-faint text-xs" data-testid="totp-last-kept">
              {t("auth.totpLastKept")}
            </p>
          )}
        </div>
      ) : setup ? (
        <div className="flex flex-col gap-3" data-testid="totp-enroll">
          <div
            className="rounded-control self-start bg-white p-2"
            dangerouslySetInnerHTML={{ __html: setup.qrSvg }}
          />
          <p className="text-ink-faint text-xs">{t("auth.totpScanHelp")}</p>
          <p className="text-ink-muted font-mono text-sm break-all" data-testid="totp-secret">
            {setup.secretBase32}
          </p>
          <FormGrid>
            <LabelledField
              className="sm:col-span-2"
              label={t("auth.totpCodeLabel")}
              hint={t("auth.totpConfirmHelp")}
              render={(control) => (
                <Input
                  {...control}
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  required
                  data-testid="totp-enroll-code"
                  className="tracking-widest"
                />
              )}
            />
          </FormGrid>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={confirm}
              disabled={busy || code.replace(/\s+/gu, "").length !== 6}
              data-testid="totp-enroll-confirm"
            >
              {t("auth.totpConfirmCta")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSetup(null);
                setCode("");
                setError(null);
              }}
              data-testid="totp-enroll-cancel"
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-ink-muted text-sm" data-testid="totp-empty">
          {t("auth.totpEmpty")}
        </p>
      )}

      {error ? <FormAlert>{translateMessage(t, error)}</FormAlert> : null}
      {!credential && !setup ? (
        <Button
          type="button"
          variant="secondary"
          onClick={startEnrollment}
          disabled={busy}
          data-testid="add-totp"
          className="self-start"
        >
          {t("auth.totpAdd")}
        </Button>
      ) : null}
    </div>
  );
}
