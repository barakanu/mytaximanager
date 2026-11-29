import type { OutstandingList } from "@mtm/services";

/**
 * One driver's side of what is owed: their open advances, with the list's
 * sums worked out again over them alone.
 *
 * The debts screen opened from a driver's page (`/debts?driver=`) reads this:
 * the fleet's supplier balances are nobody's advance, and a total left at the
 * whole fleet's beside one driver's rows would say they owe what everyone does.
 */
export function advancesOf(list: OutstandingList, driverId: string): OutstandingList {
  const debts = list.debts.filter((debt) => debt.driver?.id === driverId);
  return {
    debts,
    total: debts.reduce((sum, debt) => sum + debt.outstanding, 0),
    lateCount: debts.filter((debt) => debt.standing.overdue).length,
  };
}

/** Nothing owed: what the other side of the screen shows under a driver's filter. */
export const NOTHING_OWED: OutstandingList = { debts: [], total: 0, lateCount: 0 };
