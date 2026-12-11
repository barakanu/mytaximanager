import { type BusinessDay, type CapitalSummary, computeCapitalSummary } from "@mtm/domain";
import { totalContributed } from "../documents/contributed-capital";
import {
  collectedArrears,
  outstandingTotals,
  writtenOffAdvances,
} from "../documents/debt-balances";
import { totalPaidOut } from "../documents/payouts";
import { fleetValueOn } from "../fleet/motorcycles";
import { accountBalances, lifetimeTotals } from "../ledger/balances";

/**
 * Capital and return, as the books stand on `today`.
 *
 * The fleet's value is the purchase price of the motorcycles still in it,
 * decided by the dates like everything else (`fleetValueOn`): a motorcycle
 * whose leaving day has come is gone, whatever its status says.
 */
export async function capitalReport(today: BusinessDay): Promise<CapitalSummary> {
  const [contributed, paidOut, balances, totals, outstanding, fleetValue, writtenOff, arrears] =
    await Promise.all([
      totalContributed(),
      totalPaidOut(),
      accountBalances(),
      lifetimeTotals(),
      outstandingTotals(),
      fleetValueOn(today),
      writtenOffAdvances(null, null),
      collectedArrears(null, null),
    ]);

  return computeCapitalSummary({
    contributedCapital: contributed,
    distributedCapital: paidOut,
    fleetValue,
    cumulativeRevenue: totals.cumulativeRevenue,
    cumulativeExpenses: totals.cumulativeExpenses,
    cashOnHand: balances.total,
    outstandingDebts: outstanding.supplier,
    outstandingAdvances: outstanding.advances,
    writtenOffAdvances: writtenOff,
    collectedArrears: arrears,
  });
}
