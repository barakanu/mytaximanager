"use client";

import type { Ref } from "react";
import { useEffect } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Notice } from "@/components/ui/page";
import { useToast } from "@/components/ui/use-toast";
import { translateMessage } from "@/lib/messages";
import type { QueuedNotice } from "@/lib/offline/use-queued-submit";

/**
 * What became of a queued form's last attempt, with the message's arguments
 * filled in.
 *
 * A success is said twice on screen — here, beside the form, and as the toast
 * that survives leaving it — and once to a screen reader: the toast is the
 * live region, this notice is visible only. Announced from both, a saved
 * expense was read out twice, then a third time by the sync badge. A refusal
 * is announced here, where the field it is about is.
 */
export function QueuedFormNotice({
  notice,
  alertRef,
}: {
  notice: QueuedNotice | null;
  /** Where focus lands when a refusal names no field. */
  alertRef?: Ref<HTMLDivElement>;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const toast = useToast();
  const text = notice ? translateMessage(t, notice.key, notice.params, locale) : null;

  useEffect(() => {
    if (!notice || notice.tone !== "positive" || !text) return;
    toast.push("positive", text);
  }, [notice, text, toast]);

  if (!notice || !text) return null;
  const critical = notice.tone === "critical";
  return (
    <Notice
      ref={alertRef}
      tone={notice.tone}
      {...(critical ? { role: "alert" as const, tabIndex: -1 } : {})}
    >
      <span data-testid={critical ? "queued-form-refusal" : "queued-form-saved"}>{text}</span>
    </Notice>
  );
}
