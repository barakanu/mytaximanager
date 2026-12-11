"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/page";
import { translateMessage } from "@/lib/messages";
import {
  type PushRefusal,
  currentReminders,
  pushSupport,
  subscribeToReminders,
  unsubscribeFromReminders,
} from "@/lib/push-client";

/**
 * Evening reminders on the current device: turned on, and turned off.
 *
 * Permission is requested on a tap, never on page load: a browser that is asked
 * without context refuses on the user's behalf, and the prompt cannot be shown
 * a second time.
 *
 * What each step does with the browser and the server is `lib/push-client.ts`;
 * this component holds the state its answers move it through. "On" is said
 * only once the server has the subscription — a toggle that reads "enabled"
 * while no reminder will ever arrive is worse than none.
 *
 * Reminders go to managers alone; any other account is told so rather than
 * offered a switch that does nothing.
 */

/**
 * `checking` is the first paint: the browser has not yet said whether it
 * holds a subscription, and a switch that read "enable" for a moment and then
 * "disable" was a switch that flickered on every visit.
 */
type State =
  "checking" | "unsupported" | "installFirst" | "blocked" | "enabled" | "available" | "working";

export function PushToggle({ receivesReminders }: { receivesReminders: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, setState] = useState<State>("checking");
  const [refusal, setRefusal] = useState<PushRefusal | null>(null);

  useEffect(() => {
    if (!receivesReminders) return;
    const support = pushSupport();
    if (support !== "ready") {
      setState(support);
      return;
    }
    void currentReminders().then(setState, () => setState("unsupported"));
  }, [receivesReminders]);

  const enable = useCallback(async () => {
    setState("working");
    setRefusal(null);
    const outcome = await subscribeToReminders();
    if (outcome.status === "available" && outcome.refusal) setRefusal(outcome.refusal);
    setState(outcome.status);
  }, []);

  const disable = useCallback(async () => {
    setState("working");
    setRefusal(null);
    const refused = await unsubscribeFromReminders();
    setRefusal(refused);
    setState(refused ? "enabled" : "available");
  }, []);

  if (!receivesReminders) return <Notice tone="info">{t("notifications.partnerHelp")}</Notice>;
  if (state === "unsupported") return <Notice tone="info">{t("notifications.unsupported")}</Notice>;
  if (state === "installFirst") {
    return <Notice tone="info">{t("notifications.installFirst")}</Notice>;
  }
  if (state === "blocked") return <Notice tone="warning">{t("notifications.blocked")}</Notice>;

  return (
    <div className="flex flex-col items-start gap-3">
      {state === "enabled" ? (
        <>
          <Notice tone="positive">{t("notifications.enabled")}</Notice>
          <Button variant="ghost" onClick={() => void disable()} data-testid="push-disable">
            {t("notifications.disable")}
          </Button>
        </>
      ) : state === "checking" ? (
        // The same control, held shut, so the row does not jump when the
        // answer arrives; the testid stays on it so a test can wait for it.
        <Button variant="secondary" disabled data-testid="push-enable">
          {t("common.working")}
        </Button>
      ) : (
        <Button
          variant="secondary"
          onClick={() => void enable()}
          busy={state === "working"}
          data-testid="push-enable"
        >
          {t("notifications.enable")}
        </Button>
      )}
      {refusal ? (
        <Notice tone="critical" role="alert">
          {translateMessage(t, refusal.key, refusal.params, locale)}
        </Notice>
      ) : null}
    </div>
  );
}
