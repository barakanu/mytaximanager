import { Prisma } from "@mtm/database";
import { type BusinessDay, CAPITAL_EXPENSE_CATEGORIES } from "@mtm/domain";

/**
 * The domain's rules, restated in SQL for the reports that sum rows where they
 * are stored. Each is the twin of one domain function, and a test holds the
 * two to the same answer: a figure summed in SQL and the same figure walked in
 * code must never disagree about which rows count.
 */

/**
 * The twin of `isOperatingCategory`: an expense row that is a cost of running
 * the fleet, the categories the domain names as capital left out
 * (`tests/reporting/operating-costs.test.ts`).
 */
export const operatingCategoryOnly = Prisma.sql`category::text <> ALL(${[...CAPITAL_EXPENSE_CATEGORIES]}::text[])`;

/**
 * The twin of `stoodAtEndOf`: the records of a table as they stood at the end
 * of `asOf` in the fleet's calendar — written by then, and not voided by then
 * (`tests/reporting/as-it-stood-twin.test.ts`, over the export's fixture, in
 * three zones).
 *
 * The end of the day is computed once, as an instant, so both comparisons are
 * plain range conditions on the column.
 */
export function asItStood(asOf: BusinessDay, timeZone: string): Prisma.Sql {
  const endOfDay = Prisma.sql`((${asOf}::date + 1)::timestamp AT TIME ZONE ${timeZone})`;
  return Prisma.sql`("createdAt" < ${endOfDay} AND ("voidedAt" IS NULL OR "voidedAt" >= ${endOfDay}))`;
}
