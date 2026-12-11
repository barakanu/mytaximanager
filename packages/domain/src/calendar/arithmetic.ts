/**
 * Arithmetic from one business day to another.
 *
 * Pure string and UTC work: a business day is a calendar date with no time and
 * no zone, so none of this needs the fleet's terms — only "is that a working
 * day *here*" takes the working days, as an argument.
 */

import type { Weekday } from "../operating-terms";
import { type BusinessDay, businessDayToDate, dateToBusinessDay } from "./business-day";

/** A calendar day in milliseconds; a business day never meets daylight saving. */
const DAY_MS = 86_400_000;

/** Shifts a business day by a number of days, forwards or backwards. */
export function addDays(day: BusinessDay, count: number): BusinessDay {
  const base = businessDayToDate(day);
  base.setUTCDate(base.getUTCDate() + count);
  return dateToBusinessDay(base);
}

/**
 * The same day, `count` months on, held inside the month it lands in.
 *
 * The 31st of January is the 28th of February and the 29th of February the
 * 28th of the next one: a date at the end of a month stays at the end of a
 * month, rather than rolling into the first days of the one after.
 */
export function addMonths(day: BusinessDay, count: number): BusinessDay {
  const base = businessDayToDate(day);
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth() + count;
  const lastDayOfTarget = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const dayOfMonth = Math.min(base.getUTCDate(), lastDayOfTarget);
  return dateToBusinessDay(new Date(Date.UTC(year, month, dayOfMonth)));
}

/**
 * Whole days from `from` to `to`: 0 on the same day, 1 to the next, negative
 * when `to` is behind. "Expires in 3 days", "due in 5 days", the length of a
 * span less one — every count between two days is this one.
 */
export function dayCount(from: BusinessDay, to: BusinessDay): number {
  return Math.round((businessDayToDate(to).getTime() - businessDayToDate(from).getTime()) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(day: BusinessDay): Weekday {
  return businessDayToDate(day).getUTCDay() as Weekday;
}

/**
 * Is the day one on which takings are due?
 *
 * The days left out belong to the driver. Which ones those are is an
 * arrangement between people, so it comes from the operation's terms rather
 * than from an assumption baked in here.
 */
export function isWorkingDay(day: BusinessDay, workingDays: readonly Weekday[]): boolean {
  return workingDays.includes(dayOfWeek(day));
}

/** Inclusive list of days between two bounds. */
export function daysBetween(from: BusinessDay, to: BusinessDay): BusinessDay[] {
  return calendarBetween(from, to).map((entry) => entry.day);
}

export interface CalendarDay {
  readonly day: BusinessDay;
  /** 0 = Sunday … 6 = Saturday. */
  readonly weekday: Weekday;
}

/**
 * Every day between two bounds, inclusive, with its weekday.
 *
 * One `Date` walked forward rather than a parse and a format per day: reports
 * over a year of a fleet ask for the calendar once per motorcycle per week, and
 * `addDays` per day was most of what they spent.
 */
export function calendarBetween(from: BusinessDay, to: BusinessDay): CalendarDay[] {
  const cursor = businessDayToDate(from);
  businessDayToDate(to);
  if (from > to) return [];
  const days: CalendarDay[] = [];
  for (;;) {
    const day = dateToBusinessDay(cursor);
    if (day > to) break;
    days.push({ day, weekday: cursor.getUTCDay() as Weekday });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** Inclusive list of working days between two bounds. */
export function workingDaysBetween(
  from: BusinessDay,
  to: BusinessDay,
  workingDays: readonly Weekday[],
): BusinessDay[] {
  const working = new Set(workingDays);
  return calendarBetween(from, to)
    .filter((entry) => working.has(entry.weekday))
    .map((entry) => entry.day);
}

/**
 * Monday of the week containing the given day.
 *
 * Weeks are reported Monday to Sunday regardless of which days are worked,
 * because that is how a week is counted in every locale this targets. Which
 * days within it earn money is a separate question, answered by the terms.
 */
export function startOfWeek(day: BusinessDay): BusinessDay {
  const index = dayOfWeek(day);
  return addDays(day, -(index === 0 ? 6 : index - 1));
}

/** Sunday of the week containing the given day. */
export function endOfWeek(day: BusinessDay): BusinessDay {
  return addDays(startOfWeek(day), 6);
}

/** First day of the month containing the given day. */
export function startOfMonth(day: BusinessDay): BusinessDay {
  return `${day.slice(0, 7)}-01` as BusinessDay;
}

/** Last day of the month containing the given day. */
export function endOfMonth(day: BusinessDay): BusinessDay {
  const base = businessDayToDate(day);
  return dateToBusinessDay(new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)));
}

/**
 * First day of the quarter containing the given day: the first of January,
 * April, July or October. Quarters are the calendar's, not the fleet's — a
 * report by quarter is read against other years, which a quarter counted from
 * the fleet's first day would not line up with.
 */
export function startOfQuarter(day: BusinessDay): BusinessDay {
  const month = Number(day.slice(5, 7));
  const first = month - ((month - 1) % 3);
  return `${day.slice(0, 4)}-${String(first).padStart(2, "0")}-01` as BusinessDay;
}

/** Last day of the quarter containing the given day. */
export function endOfQuarter(day: BusinessDay): BusinessDay {
  return endOfMonth(addMonths(startOfQuarter(day), 2));
}

/** First day of the year containing the given day. */
export function startOfYear(day: BusinessDay): BusinessDay {
  return `${day.slice(0, 4)}-01-01` as BusinessDay;
}

/** Last day of the year containing the given day. */
export function endOfYear(day: BusinessDay): BusinessDay {
  return `${day.slice(0, 4)}-12-31` as BusinessDay;
}

/**
 * Weeks covered by a span of days, both ends included, as a fractional number.
 *
 * Both ends count because both are days: a motorcycle on the road from a
 * Monday through the next Sunday has worked one week, not six sevenths of one.
 * Measuring the gap between the two dates instead left every span a day short,
 * and a pace divided by it a little too high. `from` is on or before `to`.
 */
export function weeksCovered(from: BusinessDay, to: BusinessDay): number {
  return (dayCount(from, to) + 1) / 7;
}
