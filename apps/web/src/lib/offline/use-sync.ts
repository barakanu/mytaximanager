"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import { nextAttemptAmong, soonerWake } from "@mtm/domain/offline/backoff";
import type { DrainRequest } from "@mtm/domain/offline/drain-request";
import type { FlushBlock } from "@mtm/domain/offline/outcome";
import { flushAttachments, onAttachmentActivity } from "./attachments";
import { reportReachability } from "./connectivity";
import { useConnectivity } from "./use-connectivity";
import type { QueueActivity } from "./delivery";
import { forgetKeptPages } from "./kept-pages";
import { flush, onQueueActivity, preloadValidation } from "./queue";
import { type RefusedItem, queueViewOf } from "./queue-view";
import { useDeviceQueue } from "./use-device-queue";
import { type RefusedRef, discardRefusal, retryRefusal } from "./refusals";
import { onSettledElsewhere, settledSince } from "./settled-at";
import { useDrainTriggers } from "./use-drain-triggers";
import { useWakeWhenDue } from "./use-wake-when-due";

/**
 * Connection state and queue depth, as the interface needs them — and the one
 * drain loop of a manager's tab.
 *
 * The manager must be able to see, at a glance, that nothing he typed has been
 * lost. A silent queue would be worse than no queue at all: he would go back to
 * keeping his own notes.
 */
export function useSync(ownerId: string) {
  const router = useRouter();
  // One store for the tab, shared with the forms: see `connectivity.ts`.
  const { connection, reachable } = useConnectivity();
  const [isFlushing, setIsFlushing] = useState(false);
  const [blocked, setBlocked] = useState<FlushBlock | null>(null);
  const [justSettled, setJustSettled] = useState(false);
  const [nextAttemptAt, setNextAttemptAt] = useState<number | null>(null);

  const device = useDeviceQueue();
  const view = useMemo(() => queueViewOf(device, ownerId), [device, ownerId]);

  /** What the queue reports about the session, wherever the report came from. */
  const hear = useCallback((report: { reachable: boolean; blocked?: FlushBlock }) => {
    reportReachability(report.reachable);
    setBlocked(report.blocked ?? null);
    // A server that has turned this session away: whatever the service worker
    // kept of this account's pages must not open for whoever signs in next.
    if (report.blocked === "NON_AUTHENTICATED" || report.blocked === "OTHER_ACCOUNT") {
      forgetKeptPages();
    }
  }, []);

  const drain = useCallback(
    async ({ force = false }: DrainRequest = {}) => {
      setIsFlushing(true);
      try {
        // Entries first: they are small, they are what the figures depend on, and
        // a returning connection may not last long enough for both.
        const summary = await flush({ force });
        hear(summary);
        setNextAttemptAt(summary.nextAttemptAt ?? null);
        // Worth saying once, briefly: the manager needs to see that what he typed
        // has actually left the device, not merely that nothing is pending.
        if (summary.sent > 0 && summary.remaining === 0) setJustSettled(true);
        // The page on screen was rendered before those entries existed on the
        // server. Without this, a day recorded offline still reads "not recorded"
        // once it has gone up, until the manager thinks to reload.
        if (summary.sent > 0) router.refresh();
        // A session the server has turned away would turn the photographs away
        // too; and one that cannot reach the server cannot reach storage either.
        if (!summary.blocked && summary.reachable) {
          const photos = await flushAttachments({ force });
          // A photograph that cannot get through is as stuck as an entry: the
          // badge says so, and the drain wakes up when its backoff ends.
          hear(photos);
          setNextAttemptAt(nextAttemptAmong([summary.nextAttemptAt, photos.nextAttemptAt]));
          if (photos.sent > 0 && photos.remaining === 0 && summary.remaining === 0) {
            setJustSettled(true);
          }
        }
      } catch (error) {
        // IndexedDB quota or a closed database must not become an unhandled
        // rejection that leaves the spinner stuck in a half-state.
        log("error", "sync.drain.failed", { error: errorName(error) });
        reportReachability(false);
      } finally {
        setIsFlushing(false);
      }
    },
    [router, hear],
  );

  /**
   * What a send a form or a picker stopped waiting for came to, landing — or
   * turned away — on its own time. An entry that landed means the page shows a
   * figure from before it; a photograph's own list reads the server again when
   * it leaves the device.
   */
  const heard = useCallback(
    (activity: QueueActivity, { refresh }: { readonly refresh: boolean }) => {
      hear(activity);
      const wakeAt = activity.nextAttemptAt;
      if (wakeAt !== undefined) setNextAttemptAt((current) => soonerWake(current, wakeAt));
      if (activity.sent > 0) {
        setJustSettled(true);
        if (refresh) router.refresh();
      }
    },
    [router, hear],
  );
  useEffect(() => onQueueActivity((activity) => heard(activity, { refresh: true })), [heard]);
  useEffect(() => onAttachmentActivity((activity) => heard(activity, { refresh: false })), [heard]);

  // An entry that landed without this page hearing of it: sent by the page that
  // was being left while this one was rendered, or by another tab. It is in the
  // books and off the device, and this page may show it in neither place.
  useEffect(() => {
    if (settledSince(performance.timeOrigin)) router.refresh();
    return onSettledElsewhere(() => router.refresh());
  }, [router]);

  useDrainTriggers(drain);
  // A backoff or an undo window ends with nothing to announce it: wake up then.
  useWakeWhenDue(nextAttemptAt, drain);

  // The schemas that judge an entry on the device carry the whole of Zod, and
  // no page needs them to render. Fetched ahead of need only while this
  // account has something waiting to go — the likeliest moment for the next
  // entry to be typed with no network — and otherwise by the first save.
  const somethingToSend = view.pendingItems.length > 0;
  useEffect(() => {
    if (somethingToSend && navigator.onLine) preloadValidation();
  }, [somethingToSend]);

  /** Clears a refusal and has the item sent again straight away. */
  const retryRefused = useCallback(async (item: RefusedRef & Pick<RefusedItem, "retryable">) => {
    if (!item.retryable) return;
    await retryRefusal(item);
  }, []);

  const discardRefused = useCallback((item: RefusedRef) => discardRefusal(item), []);

  // The confirmation clears itself. A badge that stays saying "synchronised"
  // for the rest of the day stops being read as a statement about now.
  useEffect(() => {
    if (!justSettled) return;
    const timer = setTimeout(() => setJustSettled(false), 4000);
    return () => clearTimeout(timer);
  }, [justSettled]);

  return {
    connection,
    pending: view.pending,
    pendingItems: view.pendingItems,
    refused: view.refused,
    isFlushing,
    reachable,
    blocked,
    justSettled,
    drain,
    retryRefused,
    discardRefused,
  };
}
