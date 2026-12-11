"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { dismissSetup } from "@/app/actions/setup";
import type { FormState } from "@/lib/form-action";

/** Hides getting-started from the settings hub for this browser. */
export function DismissSetupForm() {
  const t = useTranslations("settings");
  const [, dispatch, pending] = useActionState<FormState, FormData>(dismissSetup, {});

  return (
    <form action={dispatch}>
      <button
        type="submit"
        disabled={pending}
        className="text-ink-muted text-sm underline-offset-2 hover:underline"
      >
        {t("setupDismiss")}
      </button>
    </form>
  );
}
