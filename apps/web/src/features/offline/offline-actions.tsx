"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Button, buttonClass } from "@/components/ui/button";
import { type Home, onHomeChange, rememberedHome } from "@/lib/offline/home";

/**
 * The two ways out of the offline page.
 *
 * A plain anchor rather than a router link for the first: this page is served
 * by the service worker in place of whatever was asked for, and a hard
 * navigation is what lets the worker answer again — with the day's kept page,
 * or with the network. It is drawn as the primary button it is, at a button's
 * full height, through `buttonClass`, which exists for exactly this anchor.
 *
 * Where it leads depends on who last signed in on this device: a manager's
 * home is the day's entry, a partner's the overview they may read. The page
 * has no session to ask, so it reads what the signed-in layout wrote down; a
 * device nobody has signed in on, or one that refuses storage, is sent to the
 * day, as before. The same test id on either link: it is the one way home.
 */
export function OfflineActions() {
  const t = useTranslations("sync");
  const home = useRememberedHome() ?? "/today";
  return (
    <div className="flex w-full max-w-xs flex-col gap-2">
      <a
        href={home}
        className={buttonClass({ variant: "primary", size: "lg", block: true })}
        data-testid="offline-open-today"
      >
        {home === "/dashboard" ? t("openDashboard") : t("openToday")}
      </a>
      <Button variant="ghost" icon="sync" onClick={() => window.location.reload()}>
        {t("retry")}
      </Button>
    </div>
  );
}

/**
 * The home written down on this device, read again if another tab writes it.
 * `null` on the server and during hydration, so the markup matches what the
 * worker served; the device's answer replaces it right after.
 */
function useRememberedHome(): Home | null {
  return useSyncExternalStore(onHomeChange, rememberedHome, () => null);
}
