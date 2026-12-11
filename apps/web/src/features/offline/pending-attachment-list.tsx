"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { Inset, insetClass } from "@/components/ui/inset";
import { RefusedRow } from "@/features/offline/queue-items";
import { attachmentLabelKey } from "@mtm/domain/offline/describe";
import { type PendingPhoto, photoRow } from "@/lib/offline/queue-view";
import { discardRefusal, retryRefusal } from "@/lib/offline/refusals";

/**
 * Photographs of one record still on this device.
 *
 * Shown with the record's documents rather than apart from them: what the
 * manager is looking for is whether the receipt is attached, and "on its way"
 * is the answer. A refused one says why here too, with the same two ways out
 * as the sync badge — the record is where the decision about its receipt is
 * made. A photograph is called a photo, or a PDF: nobody who took it calls it
 * `image/jpeg`.
 */
export function PendingAttachmentList({ photos }: { photos: readonly PendingPhoto[] }) {
  const t = useTranslations();
  const format = useFormatter();

  if (photos.length === 0) return null;

  return (
    <ul className="flex flex-col gap-1" aria-label={t("sync.onThisDevice")}>
      {photos.map((photo) => {
        const item = photoRow(photo);
        if (item.state === "refused") {
          return (
            <RefusedRow
              key={photo.id}
              item={item}
              testId="attachment-pending"
              className={insetClass({ tone: "critical", compact: true })}
              onRetry={() => retryRefusal(item)}
              onDiscard={() => discardRefusal(item)}
            />
          );
        }
        return (
          <Inset
            as="li"
            key={photo.id}
            tone="device"
            compact
            testId="attachment-pending"
            className="flex items-center justify-between gap-3 text-sm"
          >
            <span className="text-ink-muted flex min-w-0 items-center gap-2">
              <Icon
                name={photo.contentType === "application/pdf" ? "file" : "camera"}
                size="1.05em"
                className="text-ink-faint"
              />
              <span className="truncate">{t(attachmentLabelKey(photo.contentType))}</span>
              <span className="text-ink-faint shrink-0 text-xs tabular-nums">
                {format.number(photo.sizeBytes, {
                  notation: "compact",
                  style: "unit",
                  unit: "byte",
                  unitDisplay: "narrow",
                })}
              </span>
            </span>
            <Badge tone="info" icon="sync">
              {t("sync.stateWaiting")}
            </Badge>
          </Inset>
        );
      })}
    </ul>
  );
}
