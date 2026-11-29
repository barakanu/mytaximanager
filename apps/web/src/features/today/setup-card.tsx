import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { fleetSetupProgress } from "@mtm/services";
import { ButtonLink } from "@/components/ui/button";
import { Meter } from "@/components/ui/meter";
import { SETUP_DISMISS_COOKIE } from "@/lib/setup-cookie";

/**
 * A new fleet's way to its first evening of takings, one line above the day:
 * how far setting up has come and where it continues. Gone once the required
 * steps are done, or once the manager hides it.
 */
export async function SetupCard({ fleetId, userId }: { fleetId: string; userId: string }) {
  const dismissed = (await cookies()).get(SETUP_DISMISS_COOKIE)?.value === "1";
  if (dismissed) return null;
  const progress = await fleetSetupProgress(fleetId, userId);
  if (progress.complete) return null;
  const t = await getTranslations("settings");
  return (
    <section
      className="rounded-panel bg-surface-1 shadow-panel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
      data-testid="setup-card"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-ink text-base font-medium">{t("setupTitle")}</p>
        <p className="text-ink-muted text-sm">
          {t("setupProgress", { done: progress.done, total: progress.total })}
        </p>
        <Meter value={progress.done} max={progress.total} label={t("setupTitle")} />
      </div>
      {/* Bright only while the day has no motorcycle to record: once one is in
          service, the day's bright button is the next card's. */}
      <ButtonLink href="/settings/setup" variant={progress.motorcycle ? "secondary" : "primary"}>
        {t("setupContinue")}
      </ButtonLink>
    </section>
  );
}
