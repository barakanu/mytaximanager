"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { acceptInstallOffer } from "@/lib/offline/install-offer";
import { useInstallOffer } from "@/lib/offline/use-install-offer";
import { useState } from "react";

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
 *
 * The deferred event is shared with the sync panel (`install-offer.ts`): when
 * waiting entries sit on best-effort storage, that panel can offer Install
 * even after this banner was dismissed.
 */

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
  const offer = useInstallOffer();
  const [hidden, setHidden] = useState(() => dismissedBefore());

  if (!offer || hidden) return null;

  const dismiss = () => {
    rememberDismissal();
    setHidden(true);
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
          void acceptInstallOffer();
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
