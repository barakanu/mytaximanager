import { type BusinessDay, businessDayToDate } from "@mtm/domain";
import type { DateTimeFormats } from "@mtm/platform/i18n";

/**
 * A business day as text.
 *
 * A `BusinessDay` is a calendar date, not an instant: written as UTC midnight
 * and read back in UTC, it is the same day in every zone. `formatDay` is the
 * one place that conversion meets a formatter, and it accepts only the
 * formats that read in UTC — an instant's format would read the fleet's zone
 * and could print the day before.
 */

/** The formats written for a business day: those that read the date in UTC. */
type DayFormatName = {
  [Name in keyof DateTimeFormats]: DateTimeFormats[Name] extends { readonly timeZone: "UTC" }
    ? Name
    : never;
}[keyof DateTimeFormats];

/** What next-intl's formatter offers, as far as a business day uses it. */
interface DayFormatter {
  dateTime(value: Date, format: DayFormatName): string;
}

export function formatDay(
  format: DayFormatter,
  day: BusinessDay,
  name: DayFormatName = "dayNumeric",
): string {
  return format.dateTime(businessDayToDate(day), name);
}

/**
 * Whether two days fall in one year: the year is noise on a date in the
 * current one and essential on a date from another.
 */
export function sameYear(a: BusinessDay, b: BusinessDay): boolean {
  return a.slice(0, 4) === b.slice(0, 4);
}

/**
 * A date's words set as a title: a month or a weekday begins with a capital
 * there, whatever the locale's habit for one in a sentence ("octobre 2026",
 * "mercredi").
 */
export function capitalised(words: string, locale: string): string {
  return words.charAt(0).toLocaleUpperCase(locale) + words.slice(1);
}
