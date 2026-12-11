import type { Prisma } from "@mtm/database";
import { ACCESS_ACTIONS } from "./access";
import type { AuditEntityType } from "./columns";

/**
 * What each of the activity journal's filters keeps of the trail.
 *
 * Connections are kept or dropped by `listActivity` itself: they are a table
 * of their own, and only All and Access show them.
 */

/** Money documents, counts, transfers and closings: the books filter. */
const ACTIVITY_BOOKS: readonly AuditEntityType[] = [
  "Debt",
  "Expense",
  "Revenue",
  "Contribution",
  "Repayment",
  "Sale",
  "Payout",
  "CashCount",
  "LedgerGroup",
  "PeriodClosing",
];

/**
 * Motorcycles, people, papers, tasks and the settings that shape the fleet:
 * the fleet filter. Openings of those fiches stay under All.
 */
const ACTIVITY_FLEET: readonly AuditEntityType[] = [
  "Motorcycle",
  "MotorcyclePaper",
  "DriverPaper",
  "Driver",
  "Assignment",
  "MotorcycleStandDown",
  "MotorcycleTerms",
  "DriverSuspension",
  "WorkingWeek",
  "Task",
  "LogEntry",
  "Operation",
  "FleetSettings",
  "Attachment",
];

/**
 * Door and credentials: connections, account acts, exports, sign-out and
 * refusals. A screen opened is not among them — openings drown the list and
 * stay under All.
 */
const ACCESS_SCOPE_ACTIONS = ACCESS_ACTIONS.filter((action) => action !== "VIEW");

export type ActivityScope = "all" | "books" | "fleet" | "access";

/** The trail's rows a filter keeps, for one person when one is named, past a cursor. */
export function auditWhere(
  scope: ActivityScope,
  personId: string | undefined,
  bound: Prisma.AuditEventWhereInput | undefined,
): Prisma.AuditEventWhereInput {
  const parts: Prisma.AuditEventWhereInput[] = [];
  if (scope === "books") {
    parts.push({
      entityType: { in: [...ACTIVITY_BOOKS] },
      action: { notIn: [...ACCESS_ACTIONS] },
    });
  }
  if (scope === "fleet") {
    parts.push({
      entityType: { in: [...ACTIVITY_FLEET] },
      action: { notIn: [...ACCESS_ACTIONS] },
    });
  }
  if (scope === "access") {
    // Account acts, exports, departures and refusals — not every screen
    // opened, which belongs under All. An account's page opened is an opening
    // too, though its row names a User.
    parts.push({
      OR: [
        { entityType: "User", action: { not: "VIEW" } },
        { action: { in: [...ACCESS_SCOPE_ACTIONS] } },
      ],
    });
  }
  if (personId) {
    parts.push({
      OR: [{ actorId: personId }, { AND: [{ entityType: "User" }, { entityId: personId }] }],
    });
  }
  if (bound) parts.push(bound);
  return parts.length === 0 ? {} : { AND: parts };
}
