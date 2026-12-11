import { type BusinessDay, businessDayToDate } from "@mtm/domain";

/**
 * Which days a list covers.
 *
 * Every read in this package that is about a period says so the same way, and
 * says it here: a business day is a calendar date in the fleet's time zone, and
 * turning one into the `date` column's bounds is the same two lines wherever it
 * is written. The call site still names the column it filters — `date`,
 * `contractedOn`, whatever the table calls the day — because which column a
 * window applies to is never something to infer.
 */

/** Both ends of a period, inclusive, as the day columns store them. */
export function dayRange(from: BusinessDay, to: BusinessDay) {
  return { gte: businessDayToDate(from), lte: businessDayToDate(to) };
}

/**
 * The `date` clause of a list whose ends are both optional, and nothing at all
 * when neither was asked for — an absent end means "as far as the books go",
 * not "no rows".
 */
export function dayWindowWhere(from?: BusinessDay, to?: BusinessDay) {
  if (!from && !to) return {};
  return {
    date: {
      ...(from ? { gte: businessDayToDate(from) } : {}),
      ...(to ? { lte: businessDayToDate(to) } : {}),
    },
  };
}
