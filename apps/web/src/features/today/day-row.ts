import {
  type Account,
  type BusinessDay,
  DayKind,
  type ExpenseCategory,
  type Retention,
  type MotorcycleStatus,
  type RevenueType,
  type ShortfallReason,
  type StandDownReason,
  type WeekKinds,
  dayOfWeek,
} from "@mtm/domain";
import type { DayStatusRow, OpenAdvance } from "@mtm/services";

/**
 * What the day owes of one motorcycle, as the screen needs it: the one rule's
 * answer (`expectationOf`) with nothing the screen does not show. `DUE` and
 * `NO_DRIVER` are asked for their takings; a stand-down, the driver's day and
 * a rest day are not, and the screen says which instead.
 */
export type DayOwed =
  | { readonly kind: "DUE" }
  | { readonly kind: "NO_DRIVER" }
  | {
      readonly kind: "STOOD_DOWN";
      readonly reason: StandDownReason;
      /** The stored period, which "Elle a roulé" ends. */
      readonly standDownId: string | null;
      readonly since: BusinessDay;
      readonly until: BusinessDay | null;
    }
  | { readonly kind: "DRIVER" }
  | { readonly kind: "REST" };

/** Whether the day asks this motorcycle for its takings. */
export function isAsked(owed: DayOwed): boolean {
  return owed.kind === "DUE" || owed.kind === "NO_DRIVER";
}

/**
 * What one motorcycle's day looks like to the two screens that show it.
 *
 * The entry screen and the read-only screen show the same row; the entry
 * screen also shows what the driver still owes. Types only: the `"use client"`
 * card imports this module, and a type import leaves no runtime trace of the
 * services in its bundle. Saying that once, and saying
 * the difference as `extends`, is what keeps a new field from arriving on one
 * screen and not the other — which is what happened while the same eleven
 * fields were written out twice, twenty lines apart, in `page.tsx`.
 */
export interface DayReadRow {
  readonly motorcycleId: string;
  readonly number: number;
  readonly make: string;
  readonly status: MotorcycleStatus;
  /** The terms in force that day. */
  readonly dailyTarget: number;
  readonly owed: DayOwed;
  /** The driver on duty; `null` when nobody is, `{ name: "" }` when anonymised. */
  readonly driver: { readonly name: string } | null;
  readonly recorded: {
    readonly id: string;
    readonly amount: number;
    readonly type: RevenueType;
    readonly reason: ShortfallReason | null;
    readonly note: string | null;
    /**
     * What a full day set aside for maintenance, frozen on the row. Zero when
     * the day was short and the whole takings stayed in the cash box.
     */
    readonly maintenanceShare: number;
    readonly createdBy: { readonly name: string } | null;
    /** The advance collected out of the money handed over with them, if any. */
    readonly retention: Retention | null;
    /** The gap the driver still owes for this day, when one was recorded. */
    readonly arrears?: number;
    /** A cost paid out of the takings before the handover, when one was. */
    readonly takingsCost?: {
      readonly amount: number;
      readonly category: ExpenseCategory;
      readonly description: string;
      readonly account: Account;
    };
  } | null;
  /**
   * What the driver on duty paid back on their advances that day on their
   * own, apart from any takings; zero when nothing was.
   */
  readonly repaidApart: number;
}

export interface DayRow extends DayReadRow {
  /**
   * What the driver on duty still owes on advances, oldest first.
   *
   * The driver hands over the day's takings here; this is when a repayment
   * is collected too, not three screens away on the debts page.
   */
  readonly advances: readonly OpenAdvance[];
  /**
   * Its insurance has run out, or none is known, today: the card offers to
   * take it off the road for its papers, in one tap.
   */
  readonly uninsured: boolean;
  /**
   * The rider on duty is missing a paper every driver must carry, or one has
   * already run out. A paper merely inside the warning window stays in the
   * banner above the cards.
   */
  readonly uncoveredRider: boolean;
}

/**
 * One row of the day, as a screen may have it.
 *
 * This is the boundary, and that is why it is a named function rather than a
 * spread. The entry screen is `"use client"`, so everything this returns is
 * serialised into the page — and the record it reads from carries the
 * mutation id, the cash share, the void reason, the driver's id and the
 * receipts, none of which either screen shows: the receipts live on the
 * record's own page. The maintenance share is the one part of the split the
 * row says, so a full day and a short day do not look the same. Field by
 * field on purpose:
 * `...row.revenue` would put all of it on the wire.
 *
 * The driver and the author stay as rows rather than as bare names: a driver
 * anonymised and an account erased both keep their row with an empty name, and
 * flattening here made that indistinguishable from having no driver and no
 * author at all.
 */
export function dayReadRow(row: DayStatusRow): DayReadRow {
  return {
    motorcycleId: row.motorcycle.id,
    number: row.motorcycle.number,
    make: row.motorcycle.make,
    status: row.motorcycle.status,
    dailyTarget: row.motorcycle.dailyTarget,
    owed: owedOf(row.expectation),
    driver: row.driver ? { name: row.driver.name } : null,
    recorded: row.revenue
      ? {
          id: row.revenue.id,
          amount: row.revenue.amount,
          type: row.revenue.type,
          reason: row.revenue.reason,
          note: row.revenue.note,
          maintenanceShare: row.revenue.maintenanceShare,
          createdBy: row.revenue.createdBy ? { name: row.revenue.createdBy.name } : null,
          retention: row.retention,
          ...(row.revenue.arrearsDebt ? { arrears: row.revenue.arrearsDebt.initialAmount } : {}),
          ...(row.revenue.takingsCost && row.revenue.takingsCost.voidedAt === null
            ? {
                takingsCost: {
                  amount: row.revenue.takingsCost.amount,
                  category: row.revenue.takingsCost.category,
                  description: row.revenue.takingsCost.description,
                  account: row.revenue.takingsCost.account ?? "CASH",
                },
              }
            : {}),
        }
      : null,
    repaidApart: row.repaidApart,
  };
}

/**
 * The expectation as the screen carries it. A motorcycle out of service is
 * never on the day's list; were one handed over, it would owe nothing, like
 * a rest day.
 */
function owedOf(expectation: DayStatusRow["expectation"]): DayOwed {
  switch (expectation.kind) {
    case "STOOD_DOWN":
      return {
        kind: "STOOD_DOWN",
        reason: expectation.reason,
        standDownId: expectation.standDownId ?? null,
        since: expectation.since,
        until: expectation.until,
      };
    case "DUE":
    case "NO_DRIVER":
    case "DRIVER":
    case "REST":
      return { kind: expectation.kind };
    case "OUT_OF_SERVICE":
      return { kind: "REST" };
  }
}

/**
 * What a row owes on another day than the one it was rendered for: the page
 * kept for a start with no network, opened a day later, knows the fleet as it
 * was and not what the server would say now. It says what it can from what it
 * carries — a stand-down still running, the week's kind of that weekday
 * (`week`, the week in force on the rendered day), a rider or none — which is
 * the rule's own order (`expectationOf`), read on the device.
 */
export function owedOn(
  row: Pick<DayReadRow, "owed" | "driver">,
  day: BusinessDay,
  week: WeekKinds,
): DayOwed {
  const { owed } = row;
  if (owed.kind === "STOOD_DOWN" && (owed.until === null || owed.until >= day)) return owed;
  const kind = week[dayOfWeek(day)];
  if (kind === DayKind.DRIVER) return { kind: "DRIVER" };
  if (kind === DayKind.REST) return { kind: "REST" };
  return row.driver ? { kind: "DUE" } : { kind: "NO_DRIVER" };
}
