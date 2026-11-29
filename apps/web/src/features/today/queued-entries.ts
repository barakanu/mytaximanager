import type {
  BusinessDay,
  DayEntry,
  ExpenseCategory,
  Retention,
  RevenueType,
  ShortfallReason,
} from "@mtm/domain";
import type { MessageParams } from "@mtm/domain/sync";
import { ownedBy } from "@mtm/domain/offline/owner";
import { type DeviceQueue, entryRow } from "@/lib/offline/queue-view";

/** A refusal, as the card shows it: a catalogue key and its arguments. */
export interface Message {
  readonly key: string;
  readonly params?: MessageParams;
}

/** A revenue for this day still held in the on-device queue. */
interface QueuedEntry extends DayEntry {
  readonly id: string;
  readonly held: boolean;
  readonly refusal: Message | null;
}

/** This day's queued takings, by motorcycle. */
export type QueuedEntries = Readonly<Record<string, QueuedEntry>>;

export const NO_QUEUE: QueuedEntries = {};

/**
 * The kinds that carry a day's takings: on their own, or with an advance
 * collected out of them.
 */
const TAKINGS_KINDS: ReadonlySet<string> = new Set([
  "revenue",
  "revenue_with_retention",
  "revenue_with_arrears",
  "revenue_with_takings_cost",
]);

/** What a queued revenue carries, as the day's cards read it. */
interface RevenuePayload {
  readonly motorcycleId: string;
  readonly date: string;
  readonly amount: number;
  readonly type: RevenueType;
  readonly reason?: ShortfallReason | null;
  readonly note?: string | null;
  /** Only on `revenue_with_retention`. Account may be absent on an item queued
   * before the account travelled with the retention; the cash box is then assumed. */
  readonly retention?: {
    readonly debtId: string;
    readonly amount: number;
    readonly account?: Retention["account"];
  };
  /** Only on `revenue_with_arrears`, and on a cost when the day was still short. */
  readonly arrears?: number;
  /** Only on `revenue_with_takings_cost`. */
  readonly takingsCost?: {
    readonly category: ExpenseCategory;
    readonly amount: number;
    readonly description: string;
  };
}

/**
 * What this account still has waiting for this day, by motorcycle: an entry
 * typed offline yesterday evening, then the page reloaded, is still on the
 * device and must still read as such rather than as a blank card.
 *
 * Read off the device's one live query (`queue-view.ts`), and each entry's
 * state — held for an undo, waiting, refused — is the row the sync badge
 * shows for it, so the card and the badge cannot disagree. Only this
 * account's items: a device handed to another person keeps the first one's
 * queue to itself.
 */
export function queuedEntriesOf(
  device: DeviceQueue,
  day: BusinessDay,
  ownerId: string,
  now = Date.now(),
): QueuedEntries {
  const byMotorcycle: Record<string, QueuedEntry> = {};
  for (const record of device.entries) {
    if (!TAKINGS_KINDS.has(record.kind) || !ownedBy(record, ownerId)) continue;
    const payload = record.payload as RevenuePayload;
    if (payload.date !== day) continue;
    const row = entryRow(record, now);
    byMotorcycle[payload.motorcycleId] = {
      id: record.id,
      amount: payload.amount,
      type: payload.type,
      reason: payload.reason ?? null,
      note: payload.note ?? null,
      ...(payload.retention
        ? {
            retention: {
              debtId: payload.retention.debtId,
              amount: payload.retention.amount,
              account: payload.retention.account ?? "CASH",
            },
          }
        : {}),
      ...(typeof payload.arrears === "number" ? { arrears: payload.arrears } : {}),
      ...(payload.takingsCost
        ? {
            takingsCost: {
              category: payload.takingsCost.category,
              amount: payload.takingsCost.amount,
              description: payload.takingsCost.description,
            },
          }
        : {}),
      held: row.state === "held",
      refusal:
        row.state === "refused"
          ? { key: row.reasonKey, ...(row.reasonParams ? { params: row.reasonParams } : {}) }
          : null,
    };
  }
  return Object.keys(byMotorcycle).length === 0 ? NO_QUEUE : byMotorcycle;
}
