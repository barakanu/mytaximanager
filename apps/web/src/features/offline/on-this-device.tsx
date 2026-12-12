"use client";

import { useId, useMemo } from "react";
import { useTranslations } from "next-intl";
import type { QueuedOperationDraft } from "@mtm/domain/validation";
import { EVERY_QUEUED_KIND, documentedKind } from "@mtm/domain/offline/describe";
import { ownedBy } from "@mtm/domain/offline/owner";
import { Badge } from "@/components/ui/badge";
import { PendingRow, RefusedRow } from "@/features/offline/queue-items";
import { QueueWarnings } from "@/features/offline/queue-warnings";
import { type QueueRow, entryRow, photoRow } from "@/lib/offline/queue-view";
import { oldestPendingQueuedAt } from "@/lib/offline/queue-age";
import { useDeviceQueue } from "@/lib/offline/use-device-queue";
import { useStorageDurability } from "@/lib/offline/use-storage-durability";
import { insetClass } from "@/components/ui/inset";
import { cn } from "@/lib/cn";
import { discardRefusal, retryRefusal } from "@/lib/offline/refusals";

/**
 * What this account has recorded on this device that the server has not got.
 *
 * A list rendered from the server shows only what the server has. An expense
 * typed at a pump with no signal is missing from it until the network returns —
 * and a manager who opens the expenses screen, does not see it, and types it
 * again has recorded it twice. This sits above that list and names what is
 * still on the phone, so the absence below reads as "not arrived yet" rather
 * than "not recorded".
 *
 * A refused one says why, here, and offers the same two ways out as the sync
 * badge: the manager looking at the list is the one deciding whether the entry
 * belongs in it.
 *
 * On a record's page, `recordId` narrows the list to the corrections of that
 * one record: a correction typed with no signal is otherwise invisible until
 * it leaves the device, and a manager who reopens the page and sees the old
 * figure corrects it again.
 *
 * Nothing is drawn when there is nothing waiting, and nothing on the server
 * render: the queue exists only in the browser.
 */

type Kind = QueuedOperationDraft["kind"];

/**
 * The record a queued operation is about, when it names one. Only a
 * correction does (`correct_*` payloads carry the live document's `id`); a
 * new entry has no record yet. Read defensively, like `describeOperation`: an
 * item can have sat on the device through a release that changed its shape.
 */
function recordOf(item: { readonly payload: unknown }): string | null {
  const payload = item.payload;
  if (payload === null || typeof payload !== "object" || !("id" in payload)) return null;
  return typeof payload.id === "string" ? payload.id : null;
}

export function OnThisDevice({
  ownerId,
  kinds = EVERY_QUEUED_KIND,
  recordId,
}: {
  ownerId: string;
  /**
   * The kinds of entry the screen it sits on lists; every kind the queue
   * carries by default, which is what the cash book wants.
   */
  kinds?: readonly Kind[];
  /**
   * Keep only the operations about this record — a record page's queued
   * corrections. Photographs are left out then: a record's own documents
   * panel already lists the ones waiting for it.
   */
  recordId?: string;
}) {
  const t = useTranslations();
  const titleId = useId();
  const kindsKey = [...kinds].sort((a, b) => a.localeCompare(b)).join(",");
  const durability = useStorageDurability();

  // Read from the one live query every queue screen shares; the rows are
  // built as the sync badge builds them, so the same entry reads the same in
  // both places.
  const device = useDeviceQueue();
  const oldestQueuedAt = oldestPendingQueuedAt(device.entries, device.photos, ownerId);
  const rows = useMemo((): readonly QueueRow[] => {
    const wanted = new Set(kindsKey.split(","));
    const now = Date.now();
    const entries = device.entries
      .filter(
        (item) =>
          ownedBy(item, ownerId) &&
          wanted.has(item.kind) &&
          (recordId === undefined || recordOf(item) === recordId),
      )
      .map((item) => entryRow(item, now));
    if (recordId !== undefined) return entries;
    // The photographs of the records this screen lists, after its entries: a
    // receipt photographed at the pump is as much "not arrived yet" as the
    // expense typed there.
    const photos = device.photos
      .filter((photo) => {
        const kind = documentedKind(photo.subject);
        return ownedBy(photo, ownerId) && kind !== null && wanted.has(kind);
      })
      .map(photoRow);
    return [...entries, ...photos];
  }, [device, ownerId, kindsKey, recordId]);

  if (rows.length === 0) return null;

  return (
    <section
      data-testid="on-this-device"
      aria-labelledby={titleId}
      className={cn(insetClass({ tone: "device" }), "flex flex-col gap-3")}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={titleId} className="text-ink text-sm font-semibold">
            {t("sync.onThisDevice")}
          </h2>
          <p className="text-ink-faint mt-1 text-xs">{t("sync.onThisDeviceHelp")}</p>
          <QueueWarnings
            durability={durability}
            oldestQueuedAt={oldestQueuedAt}
            pending={rows.length}
          />
        </div>
        <Badge tone="info" icon="offline">
          {t("sync.pending", { count: rows.length })}
        </Badge>
      </header>
      <ul className="divide-line/60 flex flex-col divide-y">
        {rows.map((row) =>
          row.state === "refused" ? (
            <RefusedRow
              key={row.id}
              item={row}
              testId="on-this-device-item"
              className="py-2 text-sm first:pt-0 last:pb-0"
              onRetry={() => retryRefusal(row)}
              onDiscard={() => discardRefusal(row)}
            />
          ) : (
            <PendingRow
              key={row.id}
              item={row}
              testId="on-this-device-item"
              className="py-2 text-sm first:pt-0 last:pb-0"
            />
          ),
        )}
      </ul>
    </section>
  );
}
