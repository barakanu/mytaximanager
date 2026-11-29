/**
 * How this product writes a date.
 *
 * Two kinds of date run through the books, and the difference between them is
 * invisible at the place a date is printed. A business day is a calendar date
 * the fleet worked, carried as a `Date` anchored at UTC midnight
 * (`businessDayToDate`), so it has to be read back in UTC: rendered in the
 * fleet's own zone it shows the day before wherever that zone is behind
 * Greenwich. An instant is a real moment — when a session was last seen, when
 * a correction was made — and carries no zone of its own, so it takes the
 * fleet's and shows the clock somebody was actually looking at.
 *
 * That rule used to be re-decided by hand at every call site, forty-odd times
 * across the screens and the reminders, and was written down nowhere. Here it
 * is written down once, and the name a screen asks for says which of the two
 * kinds of date it is showing.
 *
 * One table, two ways of reading it. The web app hands it to next-intl as
 * `formats.dateTime`, which makes each name a compile-checked string —
 * `format.dateTime(revenue.date, "dayFull")` — and fills in the zone the
 * instant formats leave out from the fleet's operating terms. Code that runs
 * where there is no React tree to ask, such as the reminders the worker sends,
 * spreads an entry into `Intl.DateTimeFormat` and supplies that zone itself.
 *
 * The ladder reads the same in both families: `Numeric` is all digits
 * ("02/09/26"), `Short` abbreviates the month or the weekday ("2 sept."),
 * `Long` spells the month out ("2 septembre 2026"), `Full` puts the weekday in
 * front of it ("mercredi 2 septembre 2026"). `NoYear` drops the year, which is
 * noise on a date whose year the reader already knows.
 */

export const DATE_TIME_FORMATS = {
  // A business day. UTC is not a preference here: it is where the day was
  // written, so it is the only place it can be read back from intact.
  dayNumeric: { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "UTC" },
  dayNumericNoYear: { day: "2-digit", month: "2-digit", timeZone: "UTC" },
  dayShort: { day: "numeric", month: "short", timeZone: "UTC" },
  /** The rule a day is written on in a list of movements: "ven. 25 sept.". */
  dayShortWeekday: { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" },
  /** The same rule in a list that spans more than one year. */
  dayShortWeekdayYear: {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  },
  dayLong: { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" },
  dayLongNoYear: { day: "numeric", month: "long", timeZone: "UTC" },
  dayFull: { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" },
  dayFullNoYear: { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" },
  /** The month a business day falls in, for the bars of a monthly trend. */
  monthShort: { month: "short", year: "2-digit", timeZone: "UTC" },
  /** The same month spelt out, for the title of a month's statement. */
  monthLong: { month: "long", year: "numeric", timeZone: "UTC" },
  /** The year a business day falls in, for the bars of a trend over years. */
  year: { year: "numeric", timeZone: "UTC" },
  /** A weekday on its own, for naming the days the fleet works. */
  weekdayShort: { weekday: "short", timeZone: "UTC" },
  /** The same weekday spelt out, for the title of a day that is not today. */
  weekdayLong: { weekday: "long", timeZone: "UTC" },
  /** The day of the month alone, for a cell in a strip of a week's days. */
  dayOfMonth: { day: "numeric", timeZone: "UTC" },

  // An instant. No zone is named on purpose: the fleet's own is configured
  // around these, and naming it again here would be a second answer to a
  // question that already has one.
  instantNumeric: { day: "2-digit", month: "2-digit", year: "2-digit" },
  instantLong: { day: "numeric", month: "long", year: "numeric" },
  instantShortWithTime: { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
  instantFullWithTime: {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  },
  /** The clock on a day that is already written as the list's rule. */
  instantTime: { hour: "2-digit", minute: "2-digit" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

/**
 * The table's shape, so the web app can declare these names to next-intl.
 *
 * Exported as a type of its own rather than left to `typeof`: the declaration
 * that uses it is a global one, and a global file should reach for a name, not
 * for a value it has no business importing.
 */
export type DateTimeFormats = typeof DATE_TIME_FORMATS;

/** The name of one of the formats above. */
export type DateTimeFormatName = keyof DateTimeFormats;

/** 4 January 2026, a Sunday: the week `weekdayDate` counts from. */
const REFERENCE_SUNDAY = Date.UTC(2026, 0, 4);
const DAY_MS = 86_400_000;

/**
 * A date that falls on `weekday` (0 = Sunday … 6 = Saturday), for naming a
 * weekday through a business-day format such as `weekdayShort`.
 *
 * `Intl` names a weekday only from a date. Which week the date is taken from
 * does not matter; that it is a UTC midnight does, since every business-day
 * format reads the date in UTC.
 */
export function weekdayDate(weekday: number): Date {
  return new Date(REFERENCE_SUNDAY + weekday * DAY_MS);
}
