import {
  Account,
  type AccountBalances,
  addDays,
  type BusinessDay,
  type DayCoverage,
  membersOf,
} from "@mtm/domain";
import { conflict, invalidInput } from "@mtm/domain/errors";
import { currentClosing } from "./closing";
import { accountBalances } from "./balances";
import { cashCountsOn } from "../documents/cash-counts";
import { daysToRecord } from "../reporting/days-to-record";
import { type Actor, assertFleetManager } from "../shared/actor";
import { calendarBounds } from "../shared/terms";

/**
 * What closing the books through a day would close.
 *
 * Closing is final, and the form used to default to yesterday with nothing but
 * a checkbox between the manager and it. Before confirming, he sees the working
 * days in the period that still have takings missing — once closed, whatever is
 * caught up for them posts on the first open day — the balances the closing
 * will freeze, and which accounts were not counted on that last day: a count
 * is what brings the drawer to the books, and it is still possible after the
 * closing, posted on the first open day, but the frozen balances will then
 * disagree with what was in the drawer.
 */

/** At most this many days are listed; the count covers them all. */
const PREVIEW_DAYS_LISTED = 31;

export interface ClosingPreview {
  readonly through: BusinessDay;
  /** First day the closing would cover: the day after the current closing. */
  readonly from: BusinessDay;
  readonly incompleteDayCount: number;
  /** The earliest incomplete days, oldest first, at most `PREVIEW_DAYS_LISTED`. */
  readonly incompleteDays: readonly DayCoverage[];
  readonly balances: AccountBalances;
  /** Accounts with no live count on `through`. */
  readonly uncountedAccounts: readonly Account[];
}

/** Read by whoever may close the books: a partner is refused as `closePeriod` refuses one. */
export async function closingPreview(through: BusinessDay, actor: Actor): Promise<ClosingPreview> {
  await assertFleetManager(actor);
  const [{ today, start }, closing] = await Promise.all([calendarBounds(), currentClosing()]);
  if (through >= today) {
    throw invalidInput("closing.notOver", `Cannot close through ${through}: the day is not over`, {
      day: through,
    });
  }
  if (closing && through <= closing.closedThrough) {
    throw conflict("closing.alreadyClosed", "The books are already closed through that day", {
      day: closing.closedThrough,
    });
  }

  // From the day after the last closing; with none, from the activity's first
  // day, since nothing before it can be missing from the books — and never
  // more than a year back, which is as far as anyone will catch up by hand.
  const yearBefore = addDays(through, -365);
  const earliest = closing ? addDays(closing.closedThrough, 1) : start;
  const from = earliest > yearBefore ? earliest : yearBefore;
  const [missing, balances, counts] = await Promise.all([
    daysToRecord(from, through),
    accountBalances(through),
    cashCountsOn(through),
  ]);
  const counted = new Set(counts.map((row) => row.account));

  return {
    through,
    from,
    incompleteDayCount: missing.length,
    incompleteDays: missing.slice(0, PREVIEW_DAYS_LISTED),
    balances,
    uncountedAccounts: membersOf(Account).filter((account) => !counted.has(account)),
  };
}
