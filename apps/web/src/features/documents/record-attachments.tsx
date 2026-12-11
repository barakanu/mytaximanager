"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AttachmentList, type AttachmentItem } from "@/features/documents/attachment-list";
import { AttachmentPicker } from "@/features/documents/attachment-picker";
import { PendingAttachmentList } from "@/features/offline/pending-attachment-list";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { documents } from "@mtm/domain/offline/describe";
import { ownedBy } from "@mtm/domain/offline/owner";
import { usePendingPhotos } from "@/lib/offline/use-pending-photos";
import { useQueueOwner } from "@/lib/offline/use-queue-owner";
import type { BusinessDay } from "@mtm/domain";

/**
 * The documents backing one record.
 *
 * A repair invoice, a transfer receipt, a registration paper, a licence: proof
 * that a figure corresponds to something that happened. One component for all
 * of them, because the flow is identical and the subject is the only thing that
 * differs — the schema already says an attachment documents exactly one record,
 * and the server enforces it.
 *
 * Folded away behind a count. Expanded in place it put a button and two lines
 * of instructions into every row of a sixty-row table: a screen where the
 * expenses were harder to read than the controls for photographing them.
 *
 * Loaded with the page rather than fetched per row; a new upload refreshes only
 * the record it belongs to. A photograph still on the device is listed with the
 * record's documents and counted in the summary from the moment it is taken,
 * so nobody photographs the same receipt again while it waits; when it leaves
 * the device, the list is read again from the server.
 */
export function RecordAttachments({
  subject,
  day,
  initial,
  canRemove = true,
  readOnly = false,
  inline = false,
}: {
  /** Exactly one entry, naming the record this documents. */
  subject: Record<string, string>;
  day: BusinessDay;
  initial: readonly AttachmentItem[];
  canRemove?: boolean;
  /** A reader who may open the documents but neither add nor withdraw one. */
  readOnly?: boolean;
  /**
   * Open on the page rather than folded behind a count: on the record's own
   * page the documents have a card to themselves, and a fold inside it would
   * be one tap for nothing.
   */
  inline?: boolean;
}) {
  const t = useTranslations("attachment");
  const [items, setItems] = useState<AttachmentItem[]>(() => [...initial]);

  const query = new URLSearchParams(subject).toString();

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/attachments?${query}`);
    if (!response.ok) return;
    const body = (await response.json()) as { attachments: AttachmentItem[] };
    setItems(body.attachments);
  }, [query]);

  // Only this account's: another person's photographs left on a shared phone
  // are neither shown nor counted here, and a reader adds none.
  const owner = useQueueOwner();
  const photos = usePendingPhotos();
  const waiting = useMemo(() => {
    if (readOnly) return [];
    const record = Object.fromEntries(new URLSearchParams(query));
    return photos.filter((photo) => ownedBy(photo, owner) && documents(photo, record));
  }, [photos, owner, query, readOnly]);

  // A photograph that has left the device is on the server now, or was let go:
  // either way the server's list is the one to show.
  const waitingIds = waiting.map((photo) => photo.id).join(",");
  const previousIds = useRef(waitingIds);
  useEffect(() => {
    const before = previousIds.current.split(",").filter(Boolean);
    previousIds.current = waitingIds;
    const still = new Set(waitingIds.split(","));
    if (before.some((id) => !still.has(id))) void refresh();
  }, [waitingIds, refresh]);

  // Nothing to read and nothing a reader may add: no control at all.
  if (readOnly && items.length === 0) return null;

  const count = items.length + waiting.length;

  const body = (
    <div className="flex flex-col gap-3">
      {items.length > 0 || waiting.length === 0 ? (
        <AttachmentList
          items={items}
          canRemove={canRemove && !readOnly}
          onRemoved={(id) => setItems((current) => current.filter((item) => item.id !== id))}
        />
      ) : null}
      <PendingAttachmentList photos={waiting} />
      {readOnly ? null : (
        <AttachmentPicker subject={subject} day={day} onAttached={() => void refresh()} />
      )}
    </div>
  );

  if (inline) return <div data-testid="attachments">{body}</div>;

  return (
    <LazyDisclosure
      testId="attachments"
      tone="quiet"
      icon="camera"
      summary={count === 0 ? t("add") : t("count", { count })}
    >
      {body}
    </LazyDisclosure>
  );
}
