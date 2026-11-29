/**
 * What a motorcycle owes on a day: one rule, answered in one order, read by
 * every screen that asks.
 *
 * The rule reads states that last, each a dated period rather than a current
 * value: the motorcycle's service dates, its stand-downs (at the garage,
 * waiting for its papers), the fleet's working week, who rides it, whether
 * that rider is suspended, and its terms. Asked in this order:
 *
 *   1. outside its service dates, nothing: it is not listed at all;
 *   2. inside a stand-down, `STOOD_DOWN` with its reason: not asked, not
 *      missing, not reminded, and out of the target;
 *   3. on a `DRIVER` or `REST` day of the week in force, nothing is owed, and
 *      the screen says which it is;
 *   4. with no driver on duty (nobody rides it, or its rider is suspended),
 *      `NO_DRIVER`: a loss against that day's target, typed by nobody;
 *   5. otherwise `DUE`, at the target in force that day.
 *
 * The periods are read once per request into a `Calendar`, sorted, and every
 * motorcycle-day is then a few binary searches in memory: a year of a fleet is
 * days × motorcycles lookups, never a query each.
 */

import { dayOfWeek } from "./calendar/arithmetic";
import type { BusinessDay } from "./calendar/business-day";
import { type ServiceWindow, isInService } from "./fleet";
import type { Weekday } from "./operating-terms";

/**
 * Why a motorcycle is off the road. Text under a CHECK in the database
 * (`motorcycle_stand_downs_reason_known`), like the papers' kinds.
 */
export const StandDownReason = {
  REPAIR: "REPAIR",
  MAINTENANCE: "MAINTENANCE",
  /** Waiting for its papers: insurance, registration, inspection. */
  PAPERS: "PAPERS",
  ACCIDENT: "ACCIDENT",
  /** Anything else, said in the note. */
  OTHER: "OTHER",
} as const;
export type StandDownReason = (typeof StandDownReason)[keyof typeof StandDownReason];

/**
 * What a weekday is, in the week in force: `DUE`, the driver owes the day's
 * takings; `DRIVER`, the motorcycle runs and the driver keeps them; `REST`, it
 * does not run. The last two weigh the same in the books and differ on the
 * screen, because that is how the fleet talks about its week.
 */
export const DayKind = {
  DUE: "DUE",
  DRIVER: "DRIVER",
  REST: "REST",
} as const;
export type DayKind = (typeof DayKind)[keyof typeof DayKind];

/** One kind per weekday, Sunday first: the index is `dayOfWeek`. */
export type WeekKinds = readonly [DayKind, DayKind, DayKind, DayKind, DayKind, DayKind, DayKind];

/** The week from a day: in force until a later one starts. */
export interface WorkingWeek {
  readonly startsOn: BusinessDay;
  readonly kinds: WeekKinds;
}

/** A period with a first day and a last one, open while it has none. */
export interface Period {
  readonly startsOn: BusinessDay;
  readonly endsOn: BusinessDay | null;
}

export interface StandDownPeriod extends Period {
  readonly reason: StandDownReason;
  /** The stored period, when it was read from one: the day's screen ends it by this. */
  readonly id?: string;
}

/** Who rode the motorcycle over a period. */
export interface RidePeriod extends Period {
  readonly driverId: string;
}

export interface SuspensionPeriod extends Period {
  readonly driverId: string;
}

/** A motorcycle's target and maintenance share, from a day. */
export interface DatedTerms {
  readonly startsOn: BusinessDay;
  readonly dailyTarget: number;
  readonly maintenanceShare: number;
}

/** Everything the rule reads about one motorcycle, over the days asked about. */
export interface MotorcycleCalendarFacts extends ServiceWindow {
  readonly id: string;
  /** At least one: a motorcycle is created with its first terms. */
  readonly terms: readonly DatedTerms[];
  /** Live periods only: a voided one never happened. */
  readonly standDowns: readonly StandDownPeriod[];
  readonly rides: readonly RidePeriod[];
}

/** The periods a request reads, once. */
export interface CalendarFacts {
  /** At least one: a database is given its first week when it is set up. */
  readonly weeks: readonly WorkingWeek[];
  readonly motorcycles: readonly MotorcycleCalendarFacts[];
  /** Live periods only. */
  readonly suspensions: readonly SuspensionPeriod[];
}

/**
 * What a motorcycle owes on a day.
 *
 * `target` is the terms in force that day; a revenue row still judges its own
 * day against the target frozen on it. A stand-down says what the day would
 * otherwise have been (`dayKind`), because a Sunday at the garage owed
 * nothing either way and must not count as a day stood down.
 */
export type Expectation =
  | { readonly kind: "OUT_OF_SERVICE" }
  | {
      readonly kind: "STOOD_DOWN";
      readonly reason: StandDownReason;
      /** The stored period, when the calendar was read from the books. */
      readonly standDownId?: string;
      readonly since: BusinessDay;
      readonly until: BusinessDay | null;
      readonly dayKind: DayKind;
      readonly target: number;
    }
  | { readonly kind: "DRIVER" }
  | { readonly kind: "REST" }
  | { readonly kind: "NO_DRIVER"; readonly target: number }
  | {
      readonly kind: "DUE";
      readonly target: number;
      readonly maintenanceShare: number;
      readonly driverId: string;
    };

export type ExpectationKind = Expectation["kind"];

/** One motorcycle's periods, each list sorted by its first day. */
interface MotorcycleIndex extends ServiceWindow {
  readonly terms: readonly DatedTerms[];
  readonly standDowns: readonly StandDownPeriod[];
  readonly rides: readonly RidePeriod[];
}

/** The periods of a request, sorted once, for the rule to read. */
export interface Calendar {
  readonly weeks: readonly WorkingWeek[];
  readonly motorcycles: ReadonlyMap<string, MotorcycleIndex>;
  readonly suspensions: ReadonlyMap<string, readonly SuspensionPeriod[]>;
}

function byStart<T extends { readonly startsOn: BusinessDay }>(list: readonly T[]): T[] {
  // ISO days sort as text.
  return [...list].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
}

/** Sorts every list once; everything after is a lookup. */
export function buildCalendar(facts: CalendarFacts): Calendar {
  if (facts.weeks.length === 0) {
    throw new Error(
      "No working week is stored. The migrate step writes the first one (`pnpm db:deploy`).",
    );
  }
  const suspensions = new Map<string, SuspensionPeriod[]>();
  for (const suspension of facts.suspensions) {
    const list = suspensions.get(suspension.driverId) ?? [];
    list.push(suspension);
    suspensions.set(suspension.driverId, list);
  }
  return {
    weeks: byStart(facts.weeks),
    motorcycles: new Map(
      facts.motorcycles.map((motorcycle) => [
        motorcycle.id,
        {
          enteredServiceOn: motorcycle.enteredServiceOn,
          leftServiceOn: motorcycle.leftServiceOn,
          terms: byStart(motorcycle.terms),
          standDowns: byStart(motorcycle.standDowns),
          rides: byStart(motorcycle.rides),
        },
      ]),
    ),
    suspensions: new Map([...suspensions].map(([driverId, list]) => [driverId, byStart(list)])),
  };
}

/** The last entry starting on or before `day`, in a list sorted by first day. */
function latestStartingBy<T extends { readonly startsOn: BusinessDay }>(
  sorted: readonly T[],
  day: BusinessDay,
): T | undefined {
  let low = 0;
  let high = sorted.length - 1;
  let found: T | undefined;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const candidate = sorted[middle]!;
    if (candidate.startsOn <= day) {
      found = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * The period covering `day`, both ends included, in a list sorted by first
 * day whose periods never overlap: the latest one begun by then, if it has
 * not ended.
 */
export function periodCovering<T extends Period>(
  sorted: readonly T[],
  day: BusinessDay,
): T | undefined {
  const candidate = latestStartingBy(sorted, day);
  return candidate && (candidate.endsOn === null || candidate.endsOn >= day)
    ? candidate
    : undefined;
}

/**
 * The entry in force on `day` in a list of things that apply from a day until
 * the next one: the latest begun by then, or the first one for a day before
 * them all — the first week and a motorcycle's first terms speak for every
 * day before them, so no day is ever without an answer.
 */
function inForceOn<T extends { readonly startsOn: BusinessDay }>(
  sorted: readonly T[],
  day: BusinessDay,
): T | undefined {
  return latestStartingBy(sorted, day) ?? sorted[0];
}

/** What a day is in the week in force: whose day it is, before any motorcycle is asked. */
export function dayKindOn(calendar: Calendar, day: BusinessDay): DayKind {
  // `buildCalendar` refuses a calendar with no week.
  return inForceOn(calendar.weeks, day)!.kinds[dayOfWeek(day)];
}

function motorcycleIn(calendar: Calendar, motorcycleId: string): MotorcycleIndex {
  const motorcycle = calendar.motorcycles.get(motorcycleId);
  if (!motorcycle) throw new Error(`The calendar was not read for motorcycle ${motorcycleId}`);
  return motorcycle;
}

/** The terms in force for a motorcycle on a day. */
export function termsOn(calendar: Calendar, motorcycleId: string, day: BusinessDay): DatedTerms {
  const terms = inForceOn(motorcycleIn(calendar, motorcycleId).terms, day);
  if (!terms) throw new Error(`Motorcycle ${motorcycleId} has no terms`);
  return terms;
}

/**
 * Who is on duty on a motorcycle on a day: whoever rides it, unless they are
 * suspended that day. `null` when nobody is.
 */
export function driverOnDutyOn(
  calendar: Calendar,
  motorcycleId: string,
  day: BusinessDay,
): string | null {
  const ride = periodCovering(motorcycleIn(calendar, motorcycleId).rides, day);
  if (!ride) return null;
  const suspended = periodCovering(calendar.suspensions.get(ride.driverId) ?? [], day);
  return suspended ? null : ride.driverId;
}

/** The one rule: what a motorcycle owes on a day, answered in the module's order. */
export function expectationOf(
  calendar: Calendar,
  motorcycleId: string,
  day: BusinessDay,
): Expectation {
  const motorcycle = motorcycleIn(calendar, motorcycleId);
  if (!isInService(motorcycle, day)) return { kind: "OUT_OF_SERVICE" };

  const dayKind = dayKindOn(calendar, day);
  const standDown = periodCovering(motorcycle.standDowns, day);
  if (standDown) {
    return {
      kind: "STOOD_DOWN",
      reason: standDown.reason,
      ...(standDown.id ? { standDownId: standDown.id } : {}),
      since: standDown.startsOn,
      until: standDown.endsOn,
      dayKind,
      target: termsOn(calendar, motorcycleId, day).dailyTarget,
    };
  }
  if (dayKind === DayKind.DRIVER) return { kind: "DRIVER" };
  if (dayKind === DayKind.REST) return { kind: "REST" };

  const terms = termsOn(calendar, motorcycleId, day);
  const driverId = driverOnDutyOn(calendar, motorcycleId, day);
  if (driverId === null) return { kind: "NO_DRIVER", target: terms.dailyTarget };
  return {
    kind: "DUE",
    target: terms.dailyTarget,
    maintenanceShare: terms.maintenanceShare,
    driverId,
  };
}

/**
 * Whether a day owes the target at all: `DUE`, `NO_DRIVER`, or a stand-down
 * on a day that would otherwise have been due. The days the performance
 * counts; a `DRIVER` or `REST` day, or one out of service, owes nothing.
 */
export function owesTarget(expectation: Expectation): boolean {
  switch (expectation.kind) {
    case "DUE":
    case "NO_DRIVER":
      return true;
    case "STOOD_DOWN":
      return expectation.dayKind === DayKind.DUE;
    default:
      return false;
  }
}

/** The week's kinds from a stored week's seven columns. */
export function weekKindsOf(week: {
  readonly sunday: DayKind;
  readonly monday: DayKind;
  readonly tuesday: DayKind;
  readonly wednesday: DayKind;
  readonly thursday: DayKind;
  readonly friday: DayKind;
  readonly saturday: DayKind;
}): WeekKinds {
  return [
    week.sunday,
    week.monday,
    week.tuesday,
    week.wednesday,
    week.thursday,
    week.friday,
    week.saturday,
  ];
}

/** The days a week owes, as weekdays (0 = Sunday): its `DUE` days. */
export function dueWeekdays(kinds: WeekKinds): Weekday[] {
  return kinds.flatMap((kind, weekday) => (kind === DayKind.DUE ? [weekday as Weekday] : []));
}
