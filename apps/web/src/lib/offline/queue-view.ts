"use client";

import type { Subscription } from "dexie";
import type { MessageParams } from "@mtm/domain/sync";
import { earliestAttemptAt, isHeldForUndo } from "@mtm/domain/offline/backoff";
import {
  type QueuedItemDescription,
  describeAttachment,
  describeOperation,
  detailOf,
} from "@mtm/domain/offline/describe";
import { isOwnerless, ownedBy } from "@mtm/domain/offline/owner";
import type { PendingAttachment, PendingMutation } from "./db";
import { openDatabase } from "./open-database";

/**
 * What is on the device, as the screens show it.
 *
 * Four screens show the queue — the sync badge, "on this device" under a list,
 * a record's own documents, a partner's refused photographs — and the manager
 * must recognise the same entry in each. So each device record becomes a row
 * here, once, and every screen reads the rows from one live query of the
 * device's database rather than opening its own.
 */

/** A photograph waiting on the device, without its bytes. */
export interface PendingPhoto {
  readonly id: string;
  readonly ownerId?: string | undefined;
  readonly subject: Readonly<Record<string, string>>;
  readonly contentType: string;
  readonly sizeBytes: number;
  /** As the device kept it: see `PendingAttachment.day`. */
  readonly day: string;
  /** When it was written to the device; used to spot a queue that has aged. */
  readonly queuedAt: number;
  readonly refused: boolean;
  /** Why, when it was: the catalogue key and the arguments its message needs. */
  readonly reasonKey?: string;
  readonly reasonParams?: MessageParams;
  /** The first moment it may be sent again, while a backoff holds it back. */
  readonly nextAttemptAt?: number;
}

/** Everything the device holds, read live: entries whole, photographs without their bytes. */
export interface DeviceQueue {
  readonly entries: readonly PendingMutation[];
  readonly photos: readonly PendingPhoto[];
}

/** One thing on the device, in the terms the manager wrote it down in. */
interface QueuedItem extends QueuedItemDescription {
  readonly id: string;
  readonly source: "entry" | "attachment";
  /** The operation's kind, for an entry: what a fix link is chosen by. */
  readonly kind: string | null;
  /** The words typed with it, when there were any. */
  readonly detail: string | null;
}

/** Something still to be sent, and what is holding it. */
export interface PendingItem extends QueuedItem {
  readonly state: "held" | "waiting";
  /** The first moment it may go, when a backoff or an undo window holds it; else null. */
  readonly nextAttemptAt: number | null;
}

/** Something the server would not take — or that cannot be sent — with what it is and why. */
export interface RefusedItem extends QueuedItem {
  readonly state: "refused";
  readonly reasonKey: string;
  readonly reasonParams?: MessageParams;
  /**
   * False for an item nobody can be shown to have queued: sending it again
   * would send it under whoever is signed in, which is what is being avoided.
   */
  readonly retryable: boolean;
}

export type QueueRow = PendingItem | RefusedItem;

/** What the sync badge counts and lists for one account. */
export interface QueueView {
  /** This account's items still on the device, refused ones included. */
  readonly pending: number;
  readonly pendingItems: readonly PendingItem[];
  readonly refused: readonly RefusedItem[];
}

/** Catalogue key for an item left on the device with no account named on it. */
const OWNERLESS_REASON_KEY = "sync.ownerUnknown";

/** A queued entry as a row. */
export function entryRow(record: PendingMutation, now = Date.now()): QueueRow {
  const item: QueuedItem = {
    id: record.id,
    source: "entry",
    kind: record.kind,
    ...describeOperation(record),
    detail: detailOf(record),
  };
  if (record.rejectedReasonKey != null) {
    return {
      ...item,
      state: "refused",
      reasonKey: record.rejectedReasonKey,
      ...(record.rejectedParams ? { reasonParams: record.rejectedParams } : {}),
      retryable: true,
    };
  }
  return {
    ...item,
    state: isHeldForUndo(record, now) ? "held" : "waiting",
    nextAttemptAt: earliestAttemptAt(record),
  };
}

/** A waiting photograph as a row. */
export function photoRow(photo: PendingPhoto): QueueRow {
  const item: QueuedItem = {
    id: photo.id,
    source: "attachment",
    kind: null,
    ...describeAttachment(photo),
    detail: null,
  };
  if (photo.refused) {
    return {
      ...item,
      state: "refused",
      reasonKey: photo.reasonKey ?? "errors.INTERNAL",
      ...(photo.reasonParams ? { reasonParams: photo.reasonParams } : {}),
      retryable: true,
    };
  }
  return { ...item, state: "waiting", nextAttemptAt: photo.nextAttemptAt ?? null };
}

/**
 * An item nobody can be shown to have queued, as a refusal: listed to be looked
 * at and let go, never sent.
 */
function ownerlessRow(row: QueueRow): RefusedItem {
  const { id, source, kind, labelKey, amount, day, detail } = row;
  return {
    id,
    source,
    kind,
    labelKey,
    amount,
    day,
    detail,
    state: "refused",
    reasonKey: OWNERLESS_REASON_KEY,
    retryable: false,
  };
}

/**
 * What one account has on the device, for the badge.
 *
 * Only this account's items: another person's, left on a shared phone, wait
 * for them and are neither counted, shown nor sent here. Both queues, because
 * a photograph the server refuses is as stuck as an entry it refuses. Items
 * with no owner at all are listed too, to be looked at and let go.
 */
export function queueViewOf(device: DeviceQueue, ownerId: string, now = Date.now()): QueueView {
  const mine = [
    ...device.entries.filter((record) => ownedBy(record, ownerId)).map((r) => entryRow(r, now)),
    ...device.photos.filter((photo) => ownedBy(photo, ownerId)).map(photoRow),
  ];
  const ownerless = [
    ...device.entries.filter(isOwnerless).map((r) => entryRow(r, now)),
    ...device.photos.filter(isOwnerless).map(photoRow),
  ].map(ownerlessRow);
  return {
    pending: mine.length,
    pendingItems: mine.filter((row): row is PendingItem => row.state !== "refused"),
    refused: [...mine.filter((row): row is RefusedItem => row.state === "refused"), ...ownerless],
  };
}

function summarise(row: PendingAttachment): PendingPhoto {
  return {
    id: row.id,
    ...(row.ownerId === undefined ? {} : { ownerId: row.ownerId }),
    subject: row.subject,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes ?? row.blob.size,
    day: row.day,
    queuedAt: row.queuedAt,
    refused: row.rejectedReasonKey != null,
    ...(row.rejectedReasonKey == null ? {} : { reasonKey: row.rejectedReasonKey }),
    ...(row.rejectedParams ? { reasonParams: row.rejectedParams } : {}),
    ...(row.nextRetryAt === undefined ? {} : { nextAttemptAt: row.nextRetryAt }),
  };
}

/** Nothing waiting: the answer before the first query, and on the server. */
export const NO_DEVICE_QUEUE: DeviceQueue = { entries: [], photos: [] };

let snapshot: DeviceQueue = NO_DEVICE_QUEUE;
let subscription: Subscription | null = null;
let opening = false;
const listeners = new Set<() => void>();

/**
 * Starts the one live query, once Dexie and the database are loaded
 * (`open-database.ts`). Whoever subscribed meanwhile is told when it first
 * answers; if everyone has left by then, it does not start.
 */
function open(): void {
  if (subscription || opening) return;
  opening = true;
  void Promise.all([openDatabase(), import("dexie")]).then(
    ([database, { liveQuery }]) => {
      opening = false;
      if (listeners.size === 0) return;
      subscription = liveQuery(async () => {
        const [entries, photos] = await Promise.all([
          database.pending.orderBy("queuedAt").toArray(),
          database.pendingAttachments.orderBy("queuedAt").toArray(),
        ]);
        return { entries, photos: photos.map(summarise) };
      }).subscribe({
        next: (device) => {
          snapshot = device.entries.length + device.photos.length === 0 ? NO_DEVICE_QUEUE : device;
          for (const notify of listeners) notify();
        },
        // A closed database shows nothing waiting rather than breaking the
        // page; the sync badge reports the failure when it next drains.
        error: () => undefined,
      });
    },
    // Dexie could not be loaded — a phone offline since before it ever was:
    // nothing is shown, and the next reader tries again.
    () => {
      opening = false;
    },
  );
}

/**
 * One query of the device's database for every component that asks.
 *
 * A list of sixty expenses renders each record's documents twice — a table and
 * a card list — and a query per copy, each reading every waiting item afresh on
 * every change to the queue, would be a hundred and twenty reads of the same
 * rows. Opened with the first reader, closed with the last.
 */
export function subscribeToDeviceQueue(listener: () => void): () => void {
  listeners.add(listener);
  open();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      subscription?.unsubscribe();
      subscription = null;
    }
  };
}

/** What the device holds, as the live query last answered. */
export function readDeviceQueue(): DeviceQueue {
  return snapshot;
}
