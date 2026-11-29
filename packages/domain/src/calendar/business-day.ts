/**
 * Working days.
 *
 * A "day" is always the calendar day where the fleet operates, never the one of
 * the browser rendering the page: partners often read the figures from another
 * continent, and a payment recorded late in the evening belongs to the day the
 * driver worked.
 *
 * Throughout the domain a day is a `YYYY-MM-DD` string — no time, no zone,
 * no ambiguity — branded `BusinessDay` so the compiler tells it from any other
 * string. A string becomes one through `toBusinessDay`, which validates it, and
 * only there; the constructors below (`businessDayOf`, `dateToBusinessDay`) and
 * the pure arithmetic in `arithmetic.ts` are the only other places that mint
 * the brand, because what they build is a day by construction. Conversion to a
 * `Date` happens only at the database boundary.
 *
 * `civilTimeOf` is the one conversion from an instant to a zone's wall clock
 * in the codebase, and `zonedInstant` the one conversion back: the day an
 * instant belongs to reads the first, the worker's schedule both.
 */

import { DomainRefusal } from "../errors";
import type { OperatingTerms } from "../operating-terms";

declare const businessDayBrand: unique symbol;

/**
 * A working day, formatted `YYYY-MM-DD`.
 *
 * It reads as a string (compare, slice, interpolate), but a string is not one:
 * a raw search parameter, a form field or a payload read back off the device
 * goes through `toBusinessDay` first.
 */
export type BusinessDay = string & { readonly [businessDayBrand]: true };

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function notADay(value: string): DomainRefusal {
  return new DomainRefusal(
    "validation.dateFormat",
    `Invalid business day: "${value}" (expected YYYY-MM-DD)`,
  );
}

/** Validates a string and returns it as a business day. */
export function toBusinessDay(value: string): BusinessDay {
  if (!DAY_PATTERN.test(value)) throw notADay(value);
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw notADay(value);
  }
  return value as BusinessDay;
}

/**
 * The same check for a value that may be anything — a payload read back off
 * the device, an argument in a refusal — where a malformed day is shown as no
 * day rather than thrown.
 */
export function businessDayOrNull(value: unknown): BusinessDay | null {
  if (typeof value !== "string") return null;
  try {
    return toBusinessDay(value);
  } catch {
    return null;
  }
}

/** What a wall clock in a time zone reads at an instant. */
interface CivilTime {
  readonly year: number;
  /** 1 = January … 12 = December. */
  readonly month: number;
  readonly day: number;
  /** 0–23. */
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Breaks an instant into the civil fields a time zone's clock shows.
 *
 * Read field by field (`formatToParts`), so nothing depends on the order a
 * locale happens to print a date in.
 */
export function civilTimeOf(instant: Date, timeZone: string): CivilTime {
  const fields = new Map(
    formatterFor(timeZone)
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  /* v8 ignore next -- every type read here was requested above, so the fallback
     cannot be reached; it stays so a missing field fails loudly as NaN rather
     than reading as zero and landing an instant on the wrong day. */
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(fields.get(type) ?? Number.NaN);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

/** How far the zone's wall clock is ahead of UTC at that instant, in milliseconds. */
function offsetMs(instant: number, timeZone: string): number {
  const wholeSecond = Math.floor(instant / 1000) * 1000;
  const local = civilTimeOf(new Date(wholeSecond), timeZone);
  const wall = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
  );
  return wall - wholeSecond;
}

/**
 * The instant a wall-clock time occurs on a given day in a time zone: the
 * inverse of `civilTimeOf`.
 *
 * The fleet's zone has no daylight saving, but the rule should not quietly
 * break if a deployment's does: the offset is re-read at the first guess, so
 * a time that exists once is exact. A time skipped by a spring-forward gap is
 * pushed forward by the length of the gap (02:30 becomes 03:30); a time
 * repeated by a fall-back resolves to one of its two occurrences.
 */
export function zonedInstant(
  day: BusinessDay,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const wall = Date.UTC(year, month - 1, date, hour, minute);
  const guess = wall - offsetMs(wall, timeZone);
  return new Date(wall - offsetMs(guess, timeZone));
}

const twoDigits = (value: number) => String(value).padStart(2, "0");

/** The day an instant falls on, where the fleet operates. */
export function businessDayOf(instant: Date, timeZone: string): BusinessDay {
  const { year, month, day } = civilTimeOf(instant, timeZone);
  return `${String(year).padStart(4, "0")}-${twoDigits(month)}-${twoDigits(day)}` as BusinessDay;
}

/**
 * The day under way at `now` where the fleet operates.
 *
 * `now` is the caller's: the domain never reads the clock, so a request reads
 * it once and every rule it applies agrees on the day.
 */
export function todayIn(terms: Pick<OperatingTerms, "timeZone">, now: Date): BusinessDay {
  return businessDayOf(now, terms.timeZone);
}

/**
 * Converts a business day to the `Date` a DATE column expects.
 *
 * PostgreSQL reads a DATE column from its UTC components, so the day is
 * anchored at UTC midnight and never shifted by an offset. The brand is the
 * proof the day was checked; checking it again here cost a parse per day in
 * every loop over a period.
 */
export function businessDayToDate(day: BusinessDay): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Reads a DATE column back as a business day. */
export function dateToBusinessDay(value: Date): BusinessDay {
  return value.toISOString().slice(0, 10) as BusinessDay;
}
