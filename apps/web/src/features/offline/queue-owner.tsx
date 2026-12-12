"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { isFleetManager, type Role } from "@mtm/domain";
// Framework-free, so a browser component may read it: one spelling of a
// thrown value's name, here as much as on the server.
import { errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import { soonerWake } from "@mtm/domain/offline/backoff";
import type { DrainRequest } from "@mtm/domain/offline/drain-request";
import { setQueueOwner } from "@mtm/domain/offline/owner";
import { flushAttachments, onAttachmentActivity } from "@/lib/offline/attachments";
import { homeFor, rememberHome } from "@/lib/offline/home";
import { ensurePersistentStorage } from "@/lib/offline/storage-persistence";
import { useDrainTriggers } from "@/lib/offline/use-drain-triggers";
import { useWakeWhenDue } from "@/lib/offline/use-wake-when-due";

/**
 * Names the account this tab's queue works for, and drains what only that
 * account can drain.
 *
 * Every signed-in account, not merely the manager. A partner photographs the
 * receipt for his own contribution — the server allows it, and the picker
 * offers it — but `attach` refuses a photograph outright while no account is
 * named, and on a phone that changed hands it would otherwise tag the
 * photograph with whoever held the tab before. This is the one place the
 * account is named, in a layout effect: those all run before any component's
 * ordinary effects in the same commit, so the sync badge's first drain — an
 * ordinary effect, wherever the badge sits in the tree — already finds it.
 *
 * The badge drains both queues for a manager, and nobody else carries it: a
 * partner's photograph that did not get through at once would sit on the
 * device for good. So for an account without the badge this drains the
 * photograph queue on its own — at the same moments the badge would, and
 * quietly, since a partner has no entries waiting and nothing to be told about.
 */
export function QueueOwner({ ownerId, role }: { ownerId: string; role: Role }) {
  /** When the first photograph held back by a backoff may go. */
  const [nextAttemptAt, setNextAttemptAt] = useState<number | null>(null);
  const drainsPhotos = !isFleetManager(role);

  // Not cleared on unmount: signing out navigates without a reload, and the
  // next account to mount names itself before anything can be queued; clearing
  // it would only risk an item going untagged.
  useLayoutEffect(() => {
    setQueueOwner(ownerId);
  }, [ownerId]);

  // Written down for the offline page, which is served with no session to
  // read and has to send a partner to the overview and a manager to the day.
  useEffect(() => {
    rememberHome(homeFor(role));
  }, [role]);

  // Ask once that IndexedDB survive storage pressure. A refusal is fine; the
  // sync panel reads the answer and warns when entries are waiting on
  // best-effort storage.
  useEffect(() => {
    void ensurePersistentStorage();
  }, [ownerId]);

  const drain = useCallback(async ({ force = false }: DrainRequest = {}) => {
    try {
      const photos = await flushAttachments({ force });
      setNextAttemptAt(photos.nextAttemptAt ?? null);
    } catch (error) {
      // IndexedDB quota or a closed database must not become an unhandled
      // rejection. The photographs are still where they were written.
      log("error", "photos.drain.failed", { error: errorName(error) });
    }
  }, []);

  // A retry on a refused photograph, shown beside its record or in the
  // partner's own badge, asks for a drain rather than running one.
  useDrainTriggers(drain, drainsPhotos);

  // A photograph that backs off while this tab is open has nothing else to
  // announce the wake moment — partners have no sync badge listening for it.
  useEffect(() => {
    if (!drainsPhotos) return;
    return onAttachmentActivity((activity) => {
      const wakeAt = activity.nextAttemptAt;
      if (wakeAt === undefined) return;
      setNextAttemptAt((current) => soonerWake(current, wakeAt));
    });
  }, [drainsPhotos]);

  // A backoff ending has nothing else to announce it, and a partner watching no
  // badge would never think to reload.
  useWakeWhenDue(nextAttemptAt, drain);

  return null;
}
