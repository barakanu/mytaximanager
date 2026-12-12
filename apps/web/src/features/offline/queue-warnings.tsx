"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { StorageDurability } from "@/lib/offline/storage-persistence";
import { STALE_QUEUE_MS } from "@/lib/offline/queue-age";

/**
 * Plain-language notices when waiting entries are at risk: storage that the
 * browser may reclaim, or a queue that has sat a full day without leaving.
 *
 * Drawn inside the sync panel and under "on this device", never as a second
 * badge — the badge's priority order stays about the network and refusals.
 */
export function QueueWarnings({
  durability,
  oldestQueuedAt,
  pending,
  now = Date.now(),
}: {
  readonly durability: StorageDurability;
  readonly oldestQueuedAt: number | null;
  readonly pending: number;
  readonly now?: number;
}) {
  const t = useTranslations("sync");
  const format = useFormatter();
  if (pending === 0) return null;

  const notices: { readonly testId: string; readonly text: string }[] = [];

  if (durability === "best-effort") {
    notices.push({ testId: "sync-storage-warning", text: t("storageNotPersistent") });
  }

  if (oldestQueuedAt !== null && now - oldestQueuedAt >= STALE_QUEUE_MS) {
    const hours = Math.max(1, Math.round((now - oldestQueuedAt) / (60 * 60 * 1000)));
    notices.push({
      testId: "sync-stale-warning",
      text: t("waitingTooLong", {
        duration: format.number(hours, {
          style: "unit",
          unit: "hour",
          unitDisplay: "long",
        }),
      }),
    });
  }

  if (notices.length === 0) return null;

  return (
    <div className="mt-2 flex flex-col gap-2">
      {notices.map((notice) => (
        <p key={notice.testId} className="text-ink-faint text-xs" data-testid={notice.testId}>
          {notice.text}
        </p>
      ))}
    </div>
  );
}
