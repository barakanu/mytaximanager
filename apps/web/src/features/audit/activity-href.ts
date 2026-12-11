import type { Route } from "next";
import { UNKNOWN_ACCOUNT, type ActivityEvent } from "@mtm/services";
import {
  accountHref,
  cashCountHref,
  contributionHref,
  debtHref,
  driverHref,
  driverPapersHref,
  expenseHref,
  logEntryHref,
  motorcycleHref,
  papersHref,
  payoutHref,
  repaymentHref,
  revenueHref,
  saleHref,
  screenHref,
  standDownsHref,
  taskHref,
  transferHref,
} from "@/lib/routes";

/**
 * Where an activity row opens.
 *
 * Settings, the fleet and money records each already have a page; this is the
 * one map from an act to that page. A row with nothing to open stays a row.
 */
export function activityHref(event: ActivityEvent, viewerId: string): Route | null {
  if (event.kind === "connection") {
    return event.accountId === viewerId ? "/settings/profile" : accountHref(event.accountId);
  }

  switch (event.entityType) {
    case "Revenue":
      return revenueHref(event.entityId);
    case "Expense":
      return expenseHref(event.entityId);
    case "Contribution":
      return contributionHref(event.entityId);
    case "Payout":
      return payoutHref(event.entityId);
    case "Repayment":
      return repaymentHref(event.entityId);
    case "Sale":
      return saleHref(event.entityId);
    case "Debt":
      return debtHref(event.entityId);
    case "CashCount":
      return cashCountHref(event.entityId);
    case "LedgerGroup":
      return transferHref(event.entityId);
    case "Motorcycle":
      return motorcycleHref(event.entityId);
    case "MotorcycleTerms":
      return event.motorcycleId ? motorcycleHref(event.motorcycleId) : null;
    case "MotorcycleStandDown":
      return event.motorcycleId ? standDownsHref(event.motorcycleId) : null;
    case "MotorcyclePaper":
      return event.motorcycleId ? papersHref(event.motorcycleId) : null;
    case "DriverPaper":
      return event.driverId ? driverPapersHref(event.driverId) : null;
    case "Assignment":
      return event.motorcycleId ? motorcycleHref(event.motorcycleId) : null;
    case "Driver":
      return driverHref(event.entityId);
    case "DriverSuspension":
      return event.driverId ? driverHref(event.driverId) : null;
    case "Task":
      return taskHref(event.entityId);
    case "LogEntry":
      return logEntryHref(event.entityId);
    case "User":
      if (event.entityId === UNKNOWN_ACCOUNT) return null;
      return event.entityId === viewerId ? "/settings/profile" : accountHref(event.entityId);
    case "Screen":
      return screenHref(event.entityId);
    case "Operation":
    case "FleetSettings":
    case "WorkingWeek":
      return "/settings/operation";
    case "Fleet":
    case "SubscriptionPayment":
      return "/billing";
    case "Invitation":
      return "/settings/accounts/invite";
    case "PlatformSettings":
      // The switch lives on the operator's console. A fleet's journal has no
      // page of its own for it.
      return null;
    case "PeriodClosing":
      return "/closing";
    case "Attachment":
      return null;
  }
}
