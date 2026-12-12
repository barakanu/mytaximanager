import { ownedBy } from "@mtm/domain/offline/owner";

/**
 * How long an entry may sit on the device before the sync UI treats it as
 * overdue. The queue only drains while the app is open; a day without opening
 * it is already a problem for cash that left the drawer.
 */
export const STALE_QUEUE_MS = 24 * 60 * 60 * 1000;

type AgedEntry = {
  readonly queuedAt: number;
  readonly ownerId?: string | undefined;
  readonly rejectedReasonKey?: string;
};

type AgedPhoto = {
  readonly queuedAt: number;
  readonly ownerId?: string | undefined;
  readonly refused: boolean;
};

/**
 * The earliest `queuedAt` among this account's items still waiting to leave
 * (refusals excluded: those need a decision, not a sync).
 */
export function oldestPendingQueuedAt(
  entries: readonly AgedEntry[],
  photos: readonly AgedPhoto[],
  ownerId: string,
): number | null {
  let oldest: number | null = null;
  for (const entry of entries) {
    if (!ownedBy(entry, ownerId) || entry.rejectedReasonKey != null) continue;
    if (oldest === null || entry.queuedAt < oldest) oldest = entry.queuedAt;
  }
  for (const photo of photos) {
    if (!ownedBy(photo, ownerId) || photo.refused) continue;
    if (oldest === null || photo.queuedAt < oldest) oldest = photo.queuedAt;
  }
  return oldest;
}

/** True when the oldest waiting item has sat for a full day or more. */
export function queueIsStale(oldestQueuedAt: number | null, now = Date.now()): boolean {
  return oldestQueuedAt !== null && now - oldestQueuedAt >= STALE_QUEUE_MS;
}
