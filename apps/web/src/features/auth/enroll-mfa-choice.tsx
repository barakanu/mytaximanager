"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { beginTotpSetup, confirmTotpEnrollment } from "@/features/auth/totp-client";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { translateMessage } from "@/lib/messages";
import { PasskeyPrompt } from "./passkey-prompt";

/**
 * Forced enrollment when the platform requires a second factor: passkey or TOTP.
 */
export function EnrollMfaChoice() {
  const t = useTranslations();
  const router = useRouter();
  const [method, setMethod] = useState<"passkey" | "totp" | null>(null);
  const [setup, setSetup] = useState<{ secretBase32: string; qrSvg: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  function pickTotp() {
    setError(null);
    setMethod("totp");
    start(async () => {
      const result = await beginTotpSetup();
      if (!result.ok) {
        setError(result.errorKey);
        setMethod(null);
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
      // Getting started for a new manager; partners are sent on from setup.
      router.replace("/settings/setup");
      router.refresh();
    });
  }

  if (method === "passkey") {
    return (
      <div className="flex flex-col gap-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setMethod(null)}
          className="self-start"
        >
          {t("common.back")}
        </Button>
        <PasskeyPrompt kind="enroll" />
      </div>
    );
  }

  if (method === "totp" && setup) {
    return (
      <div className="flex flex-col gap-3" data-testid="enroll-totp">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setMethod(null);
            setSetup(null);
          }}
          className="self-start"
        >
          {t("common.back")}
        </Button>
        <div
          className="rounded-control self-start bg-white p-2"
          dangerouslySetInnerHTML={{ __html: setup.qrSvg }}
        />
        <p className="text-ink-faint text-xs">{t("auth.totpScanHelp")}</p>
        <p className="text-ink-muted font-mono text-sm break-all" data-testid="enroll-totp-secret">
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
                data-testid="enroll-totp-code"
                className="tracking-widest"
              />
            )}
          />
        </FormGrid>
        {error ? <FormAlert>{translateMessage(t, error)}</FormAlert> : null}
        <Button
          type="button"
          onClick={confirm}
          disabled={busy || code.replace(/\s+/gu, "").length !== 6}
          data-testid="enroll-totp-confirm"
        >
          {t("auth.totpConfirmCta")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="enroll-mfa-choice">
      {error ? <FormAlert>{translateMessage(t, error)}</FormAlert> : null}
      <Button
        type="button"
        onClick={() => setMethod("passkey")}
        data-testid="enroll-choose-passkey"
      >
        {t("auth.enrollChoosePasskey")}
      </Button>
      <Button
        type="button"
        variant="secondary"
        onClick={pickTotp}
        disabled={busy}
        data-testid="enroll-choose-totp"
      >
        {t("auth.enrollChooseTotp")}
      </Button>
    </div>
  );
}
