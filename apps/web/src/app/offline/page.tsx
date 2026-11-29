import { getTranslations } from "next-intl/server";
import { Icon } from "@/components/ui/icon";
import { OfflineActions } from "@/features/offline/offline-actions";
import { OfflineExplanation } from "@/features/offline/offline-explanation";

/**
 * Shown when a navigation happens with no connection.
 *
 * Deliberately reassuring rather than apologetic: nothing typed has been lost,
 * and the page says so. What it says about the day's entry screen depends on
 * whether the worker actually holds a copy (`OfflineExplanation`).
 */
export default async function OfflinePage() {
  const t = await getTranslations("sync");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
      <span className="rounded-panel bg-warning-soft text-warning inline-flex size-12 items-center justify-center">
        <Icon name="offline" size="1.5rem" />
      </span>
      <h1 className="display text-ink text-xl text-balance">{t("offline")}</h1>
      <OfflineExplanation />
      <OfflineActions />
    </main>
  );
}
