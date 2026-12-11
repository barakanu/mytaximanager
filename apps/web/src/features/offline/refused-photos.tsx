"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { RefusedRow } from "@/features/offline/queue-items";
import { StatusPopover } from "@/features/offline/sync-popover";
import { ownedBy } from "@mtm/domain/offline/owner";
import { type RefusedItem, photoRow } from "@/lib/offline/queue-view";
import { discardRefusal, retryRefusal } from "@/lib/offline/refusals";
import { usePendingPhotos } from "@/lib/offline/use-pending-photos";

/**
 * The one thing a partner's queue can get stuck on: a photograph refused.
 *
 * A partner records no entries — `/api/sync` refuses everyone but a manager —
 * so the manager's sync badge, which drains and reports that queue, has no
 * place in a partner's header. But a partner does photograph the receipt for
 * his own contribution, and one the server refuses would otherwise sit on the
 * phone with nothing on any screen to say so, or to let it go.
 *
 * Fed by the device's own database alone, not by `useSync`: that hook mounts a
 * second drain loop beside `QueueOwner`'s and reads the server again on every
 * settlement, machinery for entries a partner never has. `QueueOwner` already
 * drains the photographs; this only shows what it could not send, and a retry
 * asks it to drain again (`requestDrain`).
 *
 * The badge's text is announced from a live region kept mounted even while
 * there is nothing to show, so that a refusal arriving is heard.
 */
export function RefusedPhotos({ ownerId }: { ownerId: string }) {
  const t = useTranslations();
  const liveId = useId();
  const photos = usePendingPhotos();

  const refused = photos
    .filter((photo) => ownedBy(photo, ownerId))
    .map(photoRow)
    .filter((row): row is RefusedItem => row.state === "refused");

  const text = refused.length > 0 ? t("sync.rejectedPhotos", { count: refused.length }) : "";

  return (
    <div className="flex items-center justify-end">
      <span id={liveId} role="status" aria-live="polite" className="sr-only">
        {text}
      </span>
      {refused.length > 0 ? (
        <StatusPopover
          testId="refused-photos"
          tone="critical"
          icon="alert"
          labelledBy={liveId}
          badge={text}
          title={t("sync.failed")}
        >
          <ul className="mt-3 flex max-h-80 flex-col gap-3 overflow-y-auto">
            {refused.map((item) => (
              <RefusedRow
                key={item.id}
                item={item}
                className="border-line border-t pt-3 first:border-t-0 first:pt-0"
                onRetry={() => retryRefusal(item)}
                onDiscard={() => discardRefusal(item)}
              />
            ))}
          </ul>
        </StatusPopover>
      ) : null}
    </div>
  );
}
