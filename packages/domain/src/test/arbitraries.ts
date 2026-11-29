import fc from "fast-check";
import type { BusinessDay } from "../calendar/business-day";
import { MAX_PLAUSIBLE_AMOUNT } from "../money/amount";
import { EXAMPLE_TERMS } from "../operating-terms";

/**
 * Generators the property tests share: days, amounts, currencies, locales.
 *
 * Every day is built from a `Date` and never from the arithmetic under test,
 * so a property about `addDays` is not proved by `addDays`.
 */

/** Any calendar day from 1970 to 2100, leap days and month ends included. */
export const businessDay = fc
  .date({
    min: new Date("1970-01-01T00:00:00Z"),
    max: new Date("2100-12-31T00:00:00Z"),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString().slice(0, 10) as BusinessDay);

/** A usable amount: a whole number of minor units, from zero to the ceiling. */
export const amount = fc.integer({ min: 0, max: MAX_PLAUSIBLE_AMOUNT });

/** A movement: at least one minor unit. */
export const positiveAmount = fc.integer({ min: 1, max: MAX_PLAUSIBLE_AMOUNT });

/** A number of minor units that is not whole. */
export const fraction = fc
  .double({ min: -MAX_PLAUSIBLE_AMOUNT, max: MAX_PLAUSIBLE_AMOUNT, noNaN: true })
  .filter((value) => !Number.isInteger(value));

/** Every currency of the worked examples: with and without a subunit. */
export const currency = fc.constantFrom(
  ...Object.values(EXAMPLE_TERMS).map((terms) => terms.currency),
);

/** Languages whose number formats differ in grouping, decimal mark and symbol side. */
export const locale = fc.constantFrom("fr", "en", "pt-BR", "ja", "de-CH", "ar-EG");
