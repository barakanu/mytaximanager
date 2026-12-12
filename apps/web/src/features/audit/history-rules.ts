import { businessDayOrNull, type BusinessDay } from "@mtm/domain";
import type { AuditEntityType } from "@mtm/services";

/**
 * How an audit trail is read on the history panel: which snapshot fields a
 * reader is shown, and which of those are money or days. Presentation only —
 * which changes may be restored is the services' to say (`isRevertible`), by
 * the rule `revertChange` applies, so the panel never offers a restore the
 * server would refuse.
 */

/**
 * Fields a reader is never shown: identifiers and secrets say nothing to a
 * person. Every identifier is `id` or ends in `Id` — the record's own, its
 * lineage, and every foreign key (`motorcycleId`, `debtId`, `voidedById`…):
 * a uuid on a history line reads as noise, and the record it names is the
 * page the reader is on, or is linked from it.
 */
const IDENTIFIER = /^(id|[a-z][A-Za-z]*Id)$/;
const SECRETS: ReadonlySet<string> = new Set(["passwordHash", "pinHash"]);

/** Snapshot fields that hold an amount in minor units. */
const MONEY_FIELDS: ReadonlySet<string> = new Set([
  "amount",
  "initialAmount",
  "purchasePrice",
  "recoveredBeforeBooks",
  "dailyTarget",
  "maintenanceShare",
  "defaultDailyTarget",
  "defaultMaintenanceShare",
  "cashShare",
  "target",
  "countedAmount",
  "bookBalance",
  "variance",
]);

/** Snapshot fields that hold a time of day, in minutes after midnight: a reminder's hour. */
const TIME_FIELD = /RemindAt$/;

/** Snapshot fields that hold a peg, in millionths (`FixedRate.scaledRate`). */
const RATE_FIELDS: ReadonlySet<string> = new Set(["pegScaled"]);

/** A stored snapshot as a field map, or nothing when it is not one. */
export function asSnapshot(value: unknown): Record<string, unknown> | null {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** How a snapshot field is read: hidden, as money, as a time of day, as a peg, or as it is. */
export function auditFieldKind(field: string): "hidden" | "money" | "time" | "rate" | "plain" {
  if (IDENTIFIER.test(field) || SECRETS.has(field)) return "hidden";
  if (MONEY_FIELDS.has(field)) return "money";
  if (TIME_FIELD.test(field)) return "time";
  if (RATE_FIELDS.has(field)) return "rate";
  return "plain";
}

/**
 * The vocabulary a snapshot field's value is a word of, named after the
 * catalogue namespace that labels it. The record decides: `status` is a
 * motorcycle's, a driver's or a task's, `kind` a paper's, a movement's or a
 * note's.
 */
export type EnumField =
  | "account"
  | "dayKind"
  | "debtType"
  | "driverStatus"
  | "expenseCategory"
  | "ledgerKind"
  | "locale"
  | "logEntryKind"
  | "motorcycleStatus"
  | "paperKind"
  | "driverPaperKind"
  | "revenueType"
  | "role"
  | "shortfallReason"
  | "standDownReason"
  | "taskRecurrence"
  | "taskStatus";

const ENUM_FIELDS: Partial<Record<AuditEntityType, Readonly<Record<string, EnumField>>>> = {
  Motorcycle: { status: "motorcycleStatus" },
  MotorcyclePaper: { kind: "paperKind" },
  DriverPaper: { kind: "driverPaperKind" },
  Driver: { status: "driverStatus" },
  Debt: { type: "debtType" },
  Expense: { category: "expenseCategory" },
  Revenue: { type: "revenueType", reason: "shortfallReason" },
  LedgerGroup: { kind: "ledgerKind" },
  User: { role: "role", locale: "locale" },
  Task: { status: "taskStatus", recurrence: "taskRecurrence" },
  LogEntry: { kind: "logEntryKind" },
  FleetSettings: {
    defaultLocale: "locale",
    expectedPaperKinds: "paperKind",
    expectedDriverPaperKinds: "driverPaperKind",
  },
  MotorcycleStandDown: { reason: "standDownReason" },
  WorkingWeek: {
    monday: "dayKind",
    tuesday: "dayKind",
    wednesday: "dayKind",
    thursday: "dayKind",
    friday: "dayKind",
    saturday: "dayKind",
    sunday: "dayKind",
  },
};

/** Which vocabulary a field of a record holds, or null for one that holds free text or a figure. */
export function enumFieldOf(entity: AuditEntityType, field: string): EnumField | null {
  // An account is an account on every record that names one.
  if (field === "account") return "account";
  return ENUM_FIELDS[entity]?.[field] ?? null;
}

/**
 * The business day a stored value names, when it names one: a DATE column is
 * snapshotted as `2026-09-01` or as the ISO instant of its midnight.
 */
export function snapshotDay(value: unknown): BusinessDay | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  return businessDayOrNull(value.slice(0, 10));
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The fields a change altered and a reader is shown, in a stable order. */
export function changedFields(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys]
    .filter((key) => auditFieldKind(key) !== "hidden")
    .filter((key) => !sameValue(before?.[key], after?.[key]))
    .sort((a, b) => a.localeCompare(b));
}
