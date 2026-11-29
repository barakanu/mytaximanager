import type { AuditEntityType } from "./columns";

/**
 * Which fiche a path opens, when it opens one.
 *
 * The first id in the path is the record; a papers page is still that
 * record. Anything else — a list, a day, a setting — is a screen, and the
 * path is its identity. The query is whoever called this one's to have
 * already reduced to the dates and the account: a search term is a name,
 * and a name does not belong on the trail.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RECORD_AT: Readonly<Record<string, AuditEntityType>> = {
  drivers: "Driver",
  fleet: "Motorcycle",
  expenses: "Expense",
  debts: "Debt",
  tasks: "Task",
  logbook: "LogEntry",
  revenues: "Revenue",
  repayments: "Repayment",
  contributions: "Contribution",
  payouts: "Payout",
  sales: "Sale",
  transfers: "LedgerGroup",
  "cash-counts": "CashCount",
  attachments: "Attachment",
};

export interface AccessSubject {
  readonly entityType: AuditEntityType;
  readonly entityId: string;
}

/** The fiche a path names, or the screen itself. */
export function accessSubject(path: string): AccessSubject {
  const queryAt = path.indexOf("?");
  const pathname = queryAt === -1 ? path : path.slice(0, queryAt);
  const segments = pathname.split("/").filter((segment) => segment.length > 0);

  if (segments[0] === "settings" && segments[1] === "accounts") {
    const account = segments[2];
    if (account && UUID.test(account)) return { entityType: "User", entityId: account };
  }

  const head = segments[0];
  const id = segments[1];
  // Own keys only: "/constructor/<id>" is a path too, and must not find
  // what every object inherits.
  const entityType = head && Object.hasOwn(RECORD_AT, head) ? RECORD_AT[head] : undefined;
  if (entityType && id && UUID.test(id)) return { entityType, entityId: id };

  return { entityType: "Screen", entityId: path.slice(0, 200) };
}
