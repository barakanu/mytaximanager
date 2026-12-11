"use client";

import { useEffect, useState } from "react";
import type { Route } from "next";
import { useTranslations } from "next-intl";
import { log } from "@mtm/platform/observability";
import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { ErrorReference } from "@/components/layout/error-screen";

/**
 * A screen inside the application that failed to render.
 *
 * Below the shell rather than instead of it: the navigation stays, and so does
 * the sync badge — the one thing that says whether what was typed on this
 * device is still waiting. The root boundary replaced all of it, which on a
 * dropped connection meant a manager who could no longer see his own queue.
 *
 * A failure with no network is said as such, with the way to the screen that
 * still works offline. The home link follows the shell's `data-home-href`
 * (today for a manager, dashboard for a partner).
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations();
  const [offline, setOffline] = useState(false);
  const [homeHref, setHomeHref] = useState<Route>("/today");

  useEffect(() => {
    setOffline(!navigator.onLine);
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    const href = document.querySelector("[data-home-href]")?.getAttribute("data-home-href");
    if (href === "/today" || href === "/dashboard") setHomeHref(href);
  }, []);

  // The digest is the only handle tying what the reader saw to a line in the
  // server log.
  useEffect(() => {
    // The server already reported the failure itself (`onRequestError`); the
    // browser keeps only the handle to find it.
    log("error", "ui.error", { digest: error.digest ?? null });
  }, [error]);

  return (
    <div
      role="alert"
      data-testid="app-error"
      className="rounded-panel bg-surface-1 mx-auto flex w-full max-w-md flex-col gap-6 p-6"
    >
      <div>
        <span className="rounded-panel bg-critical-soft text-critical inline-flex size-11 items-center justify-center">
          <Icon name={offline ? "offline" : "alert"} size="1.4rem" />
        </span>
        <h1 className="display text-ink mt-4 text-xl text-balance">
          {offline ? t("errors.networkUnavailable") : t("errors.title")}
        </h1>
        <p className="text-ink-faint mt-2 text-sm">
          {offline ? t("sync.explainOffline") : t("errors.INTERNAL")}
        </p>
        {/* The digest, for whoever is asked about this: it is what finds the
            failure in the server log. Not shown for a dropped connection,
            which has no report to find. */}
        {error.digest && !offline ? (
          <ErrorReference>{t("errors.reference", { digest: error.digest })}</ErrorReference>
        ) : null}
      </div>
      <div className="flex flex-col gap-3">
        <Button type="button" size="lg" icon="sync" onClick={reset} block>
          {t("errors.retry")}
        </Button>
        {offline ? (
          <ButtonLink
            href={homeHref}
            variant="secondary"
            size="lg"
            icon={homeHref === "/dashboard" ? "dashboard" : "today"}
            block
          >
            {homeHref === "/dashboard" ? t("nav.dashboard") : t("sync.openToday")}
          </ButtonLink>
        ) : null}
      </div>
    </div>
  );
}
