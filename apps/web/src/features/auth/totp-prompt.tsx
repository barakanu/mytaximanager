"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { assertTotp, confirmTotpEnrollment } from "@/features/auth/totp-client";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { translateMessage } from "@/lib/messages";

/**
 * Six-digit code step: assert during sign-in, or confirm enrollment.
 */
export function TotpPrompt({ kind }: { kind: "assert" | "enroll" }) {
  const t = useTranslations();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit() {
    setError(null);
    start(async () => {
      const result = kind === "assert" ? await assertTotp(code) : await confirmTotpEnrollment(code);
      if (!result.ok) {
        setError(result.errorKey);
        return;
      }
      router.replace("/");
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3" data-testid={`totp-${kind}`}>
      <FormGrid>
        <LabelledField
          className="sm:col-span-2"
          label={t("auth.totpCodeLabel")}
          hint={t(kind === "assert" ? "auth.totpAssertHelp" : "auth.totpConfirmHelp")}
          render={(control) => (
            <Input
              {...control}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              maxLength={8}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
              data-testid="totp-code"
              className="tracking-widest"
            />
          )}
        />
      </FormGrid>
      {error ? <FormAlert>{translateMessage(t, error)}</FormAlert> : null}
      <Button
        type="button"
        onClick={submit}
        disabled={pending || code.replace(/\s+/gu, "").length !== 6}
        data-testid={`totp-${kind}-submit`}
      >
        {t(kind === "assert" ? "auth.totpAssertCta" : "auth.totpConfirmCta")}
      </Button>
    </div>
  );
}
