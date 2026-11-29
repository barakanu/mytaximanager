"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PasskeyPrompt } from "./passkey-prompt";
import { TotpPrompt } from "./totp-prompt";

/**
 * When the account holds both factors, pick one. When `only` is set, skip the
 * chooser and show that factor's prompt.
 */
export function MfaFactorChoice({
  initial = "passkey",
  only,
}: {
  initial?: "passkey" | "totp";
  only?: "passkey" | "totp";
}) {
  const t = useTranslations();
  const [method, setMethod] = useState<"passkey" | "totp">(only ?? initial);

  if (only === "totp") return <TotpPrompt kind="assert" />;
  if (only === "passkey") return <PasskeyPrompt kind="assert" />;

  return (
    <div className="flex flex-col gap-4" data-testid="mfa-factor-choice">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={method === "passkey" ? "primary" : "secondary"}
          size="sm"
          onClick={() => setMethod("passkey")}
          data-testid="mfa-choose-passkey"
        >
          {t("auth.mfaChoosePasskey")}
        </Button>
        <Button
          type="button"
          variant={method === "totp" ? "primary" : "secondary"}
          size="sm"
          onClick={() => setMethod("totp")}
          data-testid="mfa-choose-totp"
        >
          {t("auth.mfaChooseTotp")}
        </Button>
      </div>
      {method === "passkey" ? <PasskeyPrompt kind="assert" /> : <TotpPrompt kind="assert" />}
    </div>
  );
}
