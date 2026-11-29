"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { BusinessDay, DayEntry } from "@mtm/domain";
import type { SubmitOutcome } from "@mtm/domain/offline/outcome";
import { type HeldEntry, hold, submit } from "@/lib/offline/queue";
import type { DayRow } from "@/features/today/day-row";
import { prepareTakings } from "@/features/ledger/payloads/entries";
import { type Message, NO_QUEUE, type QueuedEntries } from "@/features/today/queued-entries";
import { useQueuedEntries } from "@/features/today/use-queued-entries";

/**
 * Where each motorcycle's day stands, as far as this device can tell.
 *
 * Four sources agree on it: the server's rows, the on-device queue read live,
 * what this screen is sending right now, and the entry still inside its undo
 * window. A manager who cannot tell "recorded" from "on this device" records
 * the same day twice; one who cannot take back a mistaken tap corrects it with
 * a reversing entry and a reason.
 */

export type CardState =
  | { readonly kind: "recorded"; readonly entry: DayEntry }
  /** On the device, and still undoable: nothing has left. */
  | { readonly kind: "held"; readonly entry: DayEntry }
  | { readonly kind: "sending"; readonly entry: DayEntry }
  | { readonly kind: "onDevice"; readonly entry: DayEntry }
  | { readonly kind: "open"; readonly refusal: Message | null };

/** The entry that can still be taken back, for the undo bar. */
export interface Undoable {
  readonly motorcycleId: string;
  readonly number: number;
  readonly releasesAt: number;
}

/**
 * What the card says when the device's own database refused the write.
 *
 * Nothing was kept — not on the server, not in the queue — so the tap must not
 * read as recorded. The card shows the refusal and keeps what was typed, the
 * same answer `useQueuedSubmit` gives the other forms.
 */
const DEVICE_REFUSED = { status: "rejected", messageKey: "errors.INTERNAL" } as const;

export function useDayEntries(day: BusinessDay, ownerId: string, rows: readonly DayRow[]) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  /** Entries this screen has handed over and not yet seen settled. */
  const [local, setLocal] = useState<Record<string, DayEntry & { status: "sending" | "sent" }>>({});
  const [refusals, setRefusals] = useState<Record<string, Message>>({});
  const [undoable, setUndoable] = useState<Undoable | null>(null);
  const heldEntries = useRef(new Map<string, HeldEntry>());
  const leaving = useRef<AbortController | null>(null);
  /**
   * Ids that left the queue without landing: taken back by an undo, or refused
   * while this screen was still waiting and handed back to the card.
   */
  const undelivered = useRef(new Set<string>());

  // What this account still has waiting for this day, read live.
  const queued = useQueuedEntries(day, ownerId);

  // An item leaves the queue for one of three reasons: the server took it, the
  // manager abandoned it after a refusal, or he undid it. One that disappears
  // while neither refused nor undone has gone up — and is shown as recorded
  // until the refreshed page brings the server's own row.
  const previousQueue = useRef<QueuedEntries>(NO_QUEUE);
  useEffect(() => {
    const delivered = Object.entries(previousQueue.current).filter(
      ([motorcycleId, entry]) =>
        entry.refusal === null &&
        !undelivered.current.has(entry.id) &&
        queued[motorcycleId]?.id !== entry.id,
    );
    previousQueue.current = queued;
    if (delivered.length === 0) return;
    setLocal((current) => {
      const next = { ...current };
      for (const [motorcycleId, entry] of delivered) {
        next[motorcycleId] = { ...entryOf(entry), status: "sent" };
      }
      return next;
    });
  }, [queued]);

  const stateOf = (row: DayRow): CardState => {
    if (row.recorded) {
      return {
        kind: "recorded",
        entry: {
          amount: row.recorded.amount,
          type: row.recorded.type,
          reason: row.recorded.reason,
          note: row.recorded.note,
          ...(row.recorded.retention ? { retention: row.recorded.retention } : {}),
          ...(row.recorded.arrears ? { arrears: row.recorded.arrears } : {}),
          ...(row.recorded.takingsCost
            ? {
                takingsCost: {
                  category: row.recorded.takingsCost.category,
                  amount: row.recorded.takingsCost.amount,
                  description: row.recorded.takingsCost.description,
                },
              }
            : {}),
        },
      };
    }
    const mine = local[row.motorcycleId];
    const waiting = queued[row.motorcycleId];
    if (waiting?.held && waiting.refusal === null) return { kind: "held", entry: entryOf(waiting) };
    if (mine?.status === "sending") return { kind: "sending", entry: entryOf(mine) };
    if (waiting && waiting.refusal === null) return { kind: "onDevice", entry: entryOf(waiting) };
    if (mine?.status === "sent") return { kind: "recorded", entry: entryOf(mine) };
    return { kind: "open", refusal: refusals[row.motorcycleId] ?? waiting?.refusal ?? null };
  };

  /**
   * Records one motorcycle's day. True when the entry was kept or taken; false
   * when it was refused, with the refusal on the card and the form still open.
   *
   * A one-tap entry is held for the undo window before it is sent: the likeliest
   * mistake is a thumb on the wrong card, and nothing about it needs the
   * server's opinion first. An entry typed into the form is sent at once — it
   * was typed on purpose, and a refusal is worth hearing while the form is
   * still open to put it right.
   */
  const record = useCallback(
    async (row: DayRow, entry: DayEntry, mode: "tap" | "amount" | "none"): Promise<boolean> => {
      setRefusals((current) => forget(current, row.motorcycleId));
      // One undo at a time: recording the next card closes the previous window.
      for (const handle of heldEntries.current.values()) handle.release();

      const operation = prepareTakings(row.motorcycleId, day, entry).build(crypto.randomUUID());

      /** What the card does once the entry's fate is known, however it was sent. */
      const settle = (outcome: SubmitOutcome | { readonly status: "withdrawn" }) => {
        switch (outcome.status) {
          case "accepted":
            setLocal((current) => ({
              ...current,
              [row.motorcycleId]: { ...entry, status: "sent" },
            }));
            startTransition(() => router.refresh());
            return;
          case "rejected":
            undelivered.current.add(operation.payload.clientMutationId);
            setLocal((current) => forget(current, row.motorcycleId));
            setRefusals((current) => ({
              ...current,
              [row.motorcycleId]: {
                key: outcome.messageKey,
                ...(outcome.params ? { params: outcome.params } : {}),
              },
            }));
            return;
          case "cancelled":
            // A newer send took over, or the card went away: leave local state
            // for whoever is still looking.
            return;
          case "queued":
          case "withdrawn":
            // The queue shows it from here, or it is gone.
            setLocal((current) => forget(current, row.motorcycleId));
            return;
        }
      };

      if (mode !== "tap") {
        setLocal((current) => ({
          ...current,
          [row.motorcycleId]: { ...entry, status: "sending" },
        }));
        const outcome = await submit(operation, { signal: leaving.current?.signal }).catch(
          () => DEVICE_REFUSED,
        );
        settle(outcome);
        return outcome.status === "accepted" || outcome.status === "queued";
      }

      const held = await hold(operation).catch(() => DEVICE_REFUSED);
      if (!("id" in held)) {
        settle(held);
        return false;
      }

      heldEntries.current.set(row.motorcycleId, held);
      setLocal((current) => ({ ...current, [row.motorcycleId]: { ...entry, status: "sending" } }));
      setUndoable({
        motorcycleId: row.motorcycleId,
        number: row.number,
        releasesAt: held.releasesAt,
      });

      void held.outcome.then((outcome) => {
        if (heldEntries.current.get(row.motorcycleId) === held) {
          heldEntries.current.delete(row.motorcycleId);
        }
        setUndoable((current) => (current?.motorcycleId === row.motorcycleId ? null : current));
        settle(outcome);
      });
      return true;
    },
    [day, router],
  );

  /** Takes back the entry in the undo window. True when it was taken back. */
  const undo = useCallback(async (motorcycleId: string): Promise<boolean> => {
    const held = heldEntries.current.get(motorcycleId);
    if (!held) return false;
    undelivered.current.add(held.id);
    const taken = await held.undo();
    if (!taken) undelivered.current.delete(held.id);
    return taken;
  }, []);

  /**
   * Closes the undo window now: its time is up, or the screen is being left.
   * The bar goes at once — an undo offered while the entry is already on its
   * way would only answer "too late".
   */
  const closeUndo = useCallback(() => {
    setUndoable(null);
    for (const handle of heldEntries.current.values()) handle.release();
  }, []);

  // Leaving the day — another day, another screen — ends the window rather than
  // leaving an entry waiting on a timer nobody can see.
  // A typed entry still inside its foreground wait is left to the queue the same
  // way: a refusal arriving after the screen is gone stays on the device.
  useEffect(() => {
    const handles = heldEntries.current;
    const controller = new AbortController();
    leaving.current = controller;
    return () => {
      controller.abort();
      for (const handle of handles.values()) handle.release({ detached: true });
    };
  }, []);

  const states = new Map(rows.map((row) => [row.motorcycleId, stateOf(row)]));
  return { states, record, undo, undoable, closeUndo };
}

function forget<T>(record: Record<string, T>, motorcycleId: string): Record<string, T> {
  const next = { ...record };
  delete next[motorcycleId];
  return next;
}

function entryOf(entry: DayEntry): DayEntry {
  return {
    amount: entry.amount,
    type: entry.type,
    reason: entry.reason,
    note: entry.note,
    ...(entry.retention ? { retention: entry.retention } : {}),
    ...(entry.arrears ? { arrears: entry.arrears } : {}),
  };
}
