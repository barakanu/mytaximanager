"use client";

import { useEffect, useEffectEvent, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { translateMessage } from "@/lib/messages";
import { runWebAuthnCeremony } from "./webauthn-ceremony";

/**
 * The gate after a password: assert an existing passkey, or enroll the first.
 *
 * The authenticator prompt starts once on open so a field phone does not need
 * a second tap; the button remains when the person cancelled or the prompt
 * was dismissed.
 */

type Kind = "assert" | "enroll";

const KIND: Record<
  Kind,
  {
    ceremony: "assert" | "register";
    cta: "auth.passkeyCta" | "auth.passkeyEnrollCta";
    buttonTestId: string;
    promptingTestId: string;
  }
> = {
  assert: {
    ceremony: "assert",
    cta: "auth.passkeyCta",
    buttonTestId: "assert-passkey",
    promptingTestId: "assert-passkey-prompting",
  },
  enroll: {
    ceremony: "register",
    cta: "auth.passkeyEnrollCta",
    buttonTestId: "enroll-passkey",
    promptingTestId: "enroll-passkey-prompting",
  },
};

export function PasskeyPrompt({ kind }: { kind: Kind }) {
  const t = useTranslations();
  const router = useRouter();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const started = useRef(false);
  const config = KIND[kind];

  function run() {
    setErrorKey(null);
    startTransition(async () => {
      const result = await runWebAuthnCeremony(config.ceremony);
      if (!result.ok) {
        setErrorKey(result.errorKey);
        return;
      }
      router.replace(kind === "enroll" ? "/settings/setup" : "/");
      router.refresh();
    });
  }

  const promptOnOpen = useEffectEvent(() => {
    run();
  });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    promptOnOpen();
  }, []);

  return (
    <div className="flex flex-col gap-4">
      {errorKey ? <FormAlert>{translateMessage(t, errorKey)}</FormAlert> : null}
      {pending && !errorKey ? (
        <p className="text-ink-muted text-sm" data-testid={config.promptingTestId}>
          {t("auth.passkeyPrompting")}
        </p>
      ) : null}
      <Button type="button" onClick={run} disabled={pending} data-testid={config.buttonTestId}>
        {t(config.cta)}
      </Button>
      {kind === "enroll" ? (
        <p className="text-ink-faint text-sm">{t("auth.passkeyEnrollHint")}</p>
      ) : null}
    </div>
  );
}
