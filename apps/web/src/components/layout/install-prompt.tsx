"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/**
 * Offering to install the application.
 *
 * Installed, it opens from the home screen without a browser bar, keeps its
 * service worker registered, and behaves like the tool it is rather than like a
 * page somebody has to find again. That matters most for the person it was
 * written for: a manager standing outdoors, one-handed, with a driver waiting.
 *
 * Only Chromium browsers fire `beforeinstallprompt`; elsewhere this renders
 * nothing rather than explaining a menu the reader would have to go and find.
 * A dismissal is remembered, because an offer that comes back every morning is
 * an offer that trains people to ignore the top of the screen.
 */

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISSED_KEY = "mtm.install-dismissed";

/**
 * Storage may refuse: a private window, a browser with site data blocked, a
 * quota already spent. The offer then simply is not remembered as dismissed,
 * which is the mild failure — the alternative was an effect that threw before
 * the layout finished mounting.
 */
function dismissedBefore(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberDismissal(): void {
  try {
    localStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    // Shown again next time; nothing worse.
  }
}

export function InstallPrompt() {
  const t = useTranslations();
  const [offer, setOffer] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    if (dismissedBefore()) return;

    const capture = (event: Event) => {
      // Kept rather than let through: the browser's own bar appears where it
      // likes, and this one sits inside the layout where it can be dismissed.
      event.preventDefault();
      setOffer(event as InstallPromptEvent);
    };

    window.addEventListener("beforeinstallprompt", capture);
    // Once installed the offer is meaningless, and the event never fires again.
    const installed = () => setOffer(null);
    window.addEventListener("appinstalled", installed);

    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  if (!offer) return null;

  const dismiss = () => {
    rememberDismissal();
    setOffer(null);
  };

  return (
    <div
      role="status"
      className="rounded-panel bg-fill text-ink mb-6 flex flex-wrap items-center gap-3 px-4 py-3 text-sm"
    >
      <p className="min-w-40 flex-1">{t("sync.installPrompt")}</p>
      <Button
        size="sm"
        data-testid="install"
        onClick={() => {
          void offer.prompt();
          // Whatever the answer, the offer is spent: `prompt()` may be called
          // once per event.
          setOffer(null);
        }}
      >
        {t("sync.install")}
      </Button>
      <Button variant="ghost" size="sm" onClick={dismiss} aria-label={t("common.close")}>
        {t("common.close")}
      </Button>
    </div>
  );
}
