import type { Prisma } from "@mtm/database";
import { type BusinessDay, toBusinessDay } from "@mtm/domain";
import { invalidInput } from "@mtm/domain/errors";
import type { Actor } from "../shared/actor";

/**
 * A row put back as an audit event's `before` kept it.
 *
 * Master data is updated in place, and a revert of one of its changes is one
 * more update, written by the module that owns the row (`restoreX`) through
 * the same lock and the same checks its form meets. `revertChange` says which
 * module; this is what it hands over.
 */
export interface SnapshotRestore {
  readonly id: string;
  /** The row as the trail kept it (`snapshotFor`). */
  readonly snapshot: Prisma.JsonObject;
  /** Why, as the person typed it; required. */
  readonly reason: string;
  readonly actor: Actor;
  /** The fleet's day, read once: no date written back may be after it. */
  readonly today: BusinessDay;
}

/**
 * The day a snapshot names, as a form would send it: a DATE column is kept as
 * `2026-09-01`, or as the ISO instant of its midnight by a snapshot taken
 * from a Prisma row. For a money document's restore, whose schema judges it
 * (`restoredInput`).
 */
export function snapshotDay(value: unknown): unknown {
  return typeof value === "string" ? value.slice(0, 10) : value;
}

/**
 * The values of a snapshot, read back for a master-data restore, which has no
 * form schema to hand them to. The trail is JSON, written by `snapshotFor`: a
 * day is an ISO string, an amount a number, an optional field `null`. A value
 * that is missing or of another shape is refused rather than guessed at — a
 * revert that invented a figure would be worse than one that did not happen.
 */

export function restoredDay(value: unknown): BusinessDay {
  const day = snapshotDay(value);
  if (typeof day === "string") {
    try {
      return toBusinessDay(day);
    } catch {
      // Refused below, as a day that is not there.
    }
  }
  throw invalidInput("validation.dateFormat", "A restored day is missing or malformed");
}

export function restoredOptionalDay(value: unknown): BusinessDay | null {
  return value === null || value === undefined ? null : restoredDay(value);
}

export function restoredText(value: unknown): string {
  if (typeof value === "string") return value;
  throw invalidInput("errors.INVALID_INPUT", "A restored identifier is missing");
}

export function restoredOptionalText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function restoredNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  throw invalidInput("validation.amountRequired", "A restored amount is missing");
}
