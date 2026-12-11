import { describe, expect, it } from "vitest";
import {
  Account,
  AuditAction,
  DayKind,
  DebtType,
  DriverStatus,
  ExpenseCategory,
  LedgerEntryKind,
  LogEntryKind,
  MotorcycleStatus,
  PAPER_STATUS_SEVERITY,
  PaperKind,
  DriverPaperKind,
  PaymentMethod,
  PaymentStatus,
  RevenueType,
  Role,
  ShortfallReason,
  StandDownReason,
  SubscriptionPlan,
  TaskRecurrence,
  TaskStatus,
} from "@mtm/domain";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";

/**
 * Every domain enum a person sees, beside the namespace that names its values.
 *
 * The screens build a label's key from the value (`motorcycleStatus.${status}`),
 * so the compiler has nothing to check, and nothing tied a namespace to its
 * enum: a value added to the domain rendered as its raw key. This does, in
 * every catalogue: each namespace holds its enum's labels and nothing else, so
 * a label left behind by a value that is gone fails too.
 */
const LABELLED: readonly { readonly namespace: string; readonly values: readonly string[] }[] = [
  { namespace: "role", values: Object.values(Role) },
  { namespace: "motorcycleStatus", values: Object.values(MotorcycleStatus) },
  { namespace: "standDownReason", values: Object.values(StandDownReason) },
  { namespace: "dayKind", values: Object.values(DayKind) },
  { namespace: "driverStatus", values: Object.values(DriverStatus) },
  { namespace: "revenueType", values: Object.values(RevenueType) },
  { namespace: "shortfallReason", values: Object.values(ShortfallReason) },
  // The week grid's cells are narrow: the same reasons, shorter.
  { namespace: "shortfallReasonShort", values: Object.values(ShortfallReason) },
  { namespace: "expenseCategory", values: Object.values(ExpenseCategory) },
  { namespace: "account", values: Object.values(Account) },
  { namespace: "debtType", values: Object.values(DebtType) },
  { namespace: "ledgerKind", values: Object.values(LedgerEntryKind) },
  { namespace: "paperKind", values: Object.values(PaperKind) },
  { namespace: "driverPaperKind", values: Object.values(DriverPaperKind) },
  // `PaperStatus` is a type; its severity table is keyed by every member.
  { namespace: "paperStatus", values: Object.keys(PAPER_STATUS_SEVERITY) },
  { namespace: "taskRecurrence", values: Object.values(TaskRecurrence) },
  { namespace: "taskStatus", values: Object.values(TaskStatus) },
  { namespace: "logEntryKind", values: Object.values(LogEntryKind) },
  { namespace: "auditAction", values: Object.values(AuditAction) },
  { namespace: "paymentStatus", values: Object.values(PaymentStatus) },
  { namespace: "paymentMethod", values: Object.values(PaymentMethod) },
  { namespace: "subscriptionPlan", values: Object.values(SubscriptionPlan) },
];

/**
 * Not an enum's labels although its codes are in capitals: `errors` holds the
 * refusal codes beside its prose, and the factories in `@mtm/domain/errors`
 * name each code one by one.
 */
const NOT_LABELS = new Set(["errors"]);

/** Every subtree that holds a message under a key in capitals, by its path. */
function subtreesWithValues(tree: object, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, child]) => {
    if (typeof child !== "object" || child === null) return [];
    const path = prefix ? `${prefix}.${key}` : key;
    const hasValues = Object.entries(child).some(
      ([name, message]) => /^[A-Z][A-Z0-9_]*$/.test(name) && typeof message === "string",
    );
    return [...(hasValues ? [path] : []), ...subtreesWithValues(child, path)];
  });
}

describe.each([
  ["fr", fr],
  ["en", en],
])("the %s catalogue", (_, catalogue) => {
  it.each(LABELLED)(
    "labels every value of $namespace, and nothing else",
    ({ namespace, values }) => {
      const labels = ((catalogue as Record<string, unknown>)[namespace] ?? {}) as Record<
        string,
        unknown
      >;
      const unlabelled = values.filter(
        (value) => typeof labels[value] !== "string" || labels[value] === "",
      );
      expect(unlabelled, `${namespace}: values with no label`).toEqual([]);
      expect(Object.keys(labels).sort(), `${namespace}: keys that are no value`).toEqual(
        [...values].sort(),
      );
    },
  );

  it("keeps an enum's labels in one shape: a namespace of its own, `<enum>.<VALUE>`", () => {
    const known = new Set(LABELLED.map(({ namespace }) => namespace));
    const strays = subtreesWithValues(catalogue).filter(
      (path) => !known.has(path) && !NOT_LABELS.has(path),
    );
    expect(strays, "labels of values outside a namespace of their own").toEqual([]);
  });
});
