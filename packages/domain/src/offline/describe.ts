import { type BusinessDay, businessDayOrNull } from "@mtm/domain/business-day";
import type { QueuedOperationDraft } from "@mtm/domain/validation";

/**
 * What a refused item on the device is, in terms the manager recognises.
 *
 * "Send failed" beside a discard button asks him to throw away something he
 * cannot identify. The kind, the amount and the day are what he wrote it down
 * as, and what he will look for in the journal before deciding.
 *
 * Read defensively: an item can have sat on the device through a release that
 * changed its shape, and describing it must never be what fails.
 */
/**
 * What a photograph is called, by what the browser says it is.
 *
 * Written out rather than typed as a string: this package may not read the
 * catalogue, and the screens that show the label hand it to a translator
 * typed on it, so a key spelt wrong here fails their compile.
 */
type AttachmentLabelKey = "attachment.pdf" | "attachment.photo" | "attachment.one";

/** The catalogue keys an item on the device is named by, spelt out for the same reason. */
type QueuedItemLabelKey =
  | "ledgerKind.REVENUE"
  | "ledgerKind.EXPENSE"
  | "ledgerKind.TRANSFER"
  | "ledgerKind.LOAN"
  | "ledgerKind.REPAYMENT"
  | "correction.queuedRevenue"
  | "correction.queuedExpense"
  | "correction.queuedDebt"
  | "correction.queuedRepayment"
  | "retention.queued"
  | "takingsCost.queued"
  | "cashbook.queuedCount"
  | "today.withArrears"
  | "debt.one"
  | "debtType.CASH_LOAN"
  | "sync.failed"
  | AttachmentLabelKey;

export interface QueuedItemDescription {
  /** Catalogue key naming the kind of record. */
  readonly labelKey: QueuedItemLabelKey;
  /** Minor units, when the record carries one. */
  readonly amount: number | null;
  /** The day it is dated, when it carries one. */
  readonly day: BusinessDay | null;
}

const LABEL_KEYS: Record<QueuedOperationDraft["kind"], QueuedItemLabelKey> = {
  revenue: "ledgerKind.REVENUE",
  revenue_with_arrears: "today.withArrears",
  expense: "ledgerKind.EXPENSE",
  transfer: "ledgerKind.TRANSFER",
  debt: "ledgerKind.LOAN",
  repayment: "ledgerKind.REPAYMENT",
  cash_count: "cashbook.queuedCount",
  revenue_with_retention: "retention.queued",
  revenue_with_takings_cost: "takingsCost.queued",
  correct_revenue: "correction.queuedRevenue",
  correct_revenue_with_arrears: "correction.queuedRevenue",
  correct_revenue_with_takings_cost: "correction.queuedRevenue",
  correct_expense: "correction.queuedExpense",
  correct_debt: "correction.queuedDebt",
  correct_repayment: "correction.queuedRepayment",
};

/** Every kind the queue carries; a screen that lists them all asks for this. */
export const EVERY_QUEUED_KIND = Object.keys(LABEL_KEYS) as QueuedOperationDraft["kind"][];

/**
 * The words the manager typed with each kind, in the order they are looked for.
 *
 * Keyed on the union rather than on `string`, so a kind added to the queue is
 * a compile error here instead of a row that shows a bare label.
 */
const DETAIL_FIELDS: Record<QueuedOperationDraft["kind"], readonly string[]> = {
  revenue: ["note"],
  revenue_with_arrears: ["note"],
  expense: ["description", "supplier"],
  transfer: ["label"],
  debt: ["counterparty", "description"],
  repayment: ["note"],
  cash_count: ["note"],
  revenue_with_retention: ["note"],
  revenue_with_takings_cost: ["note"],
  correct_revenue: ["changeReason", "note"],
  correct_revenue_with_arrears: ["changeReason", "note"],
  correct_revenue_with_takings_cost: ["changeReason", "note"],
  correct_expense: ["changeReason", "description", "supplier"],
  correct_debt: ["changeReason", "counterparty", "description"],
  correct_repayment: ["changeReason", "note"],
};

export function describeOperation(operation: {
  kind: string;
  payload: unknown;
}): QueuedItemDescription {
  const payload = (operation.payload ?? {}) as Record<string, unknown>;
  const labelKey = LABEL_KEYS[operation.kind as QueuedOperationDraft["kind"]] ?? "sync.failed";

  if (operation.kind === "debt" || operation.kind === "correct_debt") {
    return {
      labelKey:
        payload.type === "DRIVER_LOAN"
          ? labelKey
          : payload.type === "CASH_LOAN"
            ? "debtType.CASH_LOAN"
            : "debt.one",
      amount: minorUnits(payload.initialAmount),
      day: dayOf(payload.contractedOn),
    };
  }
  if (
    operation.kind === "revenue_with_takings_cost" ||
    operation.kind === "correct_revenue_with_takings_cost"
  ) {
    // The notes in hand, as the manager counted them: the takings include
    // the cost, which never reached the drawer.
    const takings = minorUnits(payload.amount);
    const cost = (payload.takingsCost ?? {}) as Record<string, unknown>;
    const paid = minorUnits(cost.amount);
    return {
      labelKey,
      amount: takings === null || paid === null ? takings : takings - paid,
      day: dayOf(payload.date),
    };
  }
  if (operation.kind === "revenue_with_retention") {
    // What was handed over, as the manager counted it: the takings and the
    // repayment carved out of them are one sum in his hand.
    const takings = minorUnits(payload.amount);
    const retention = (payload.retention ?? {}) as Record<string, unknown>;
    const retained = minorUnits(retention.amount);
    return {
      labelKey,
      amount: takings === null || retained === null ? takings : takings + retained,
      day: dayOf(payload.date),
    };
  }
  if (operation.kind === "cash_count") {
    // The drawer, not a movement: the queue shows what was typed as counted.
    return { labelKey, amount: minorUnits(payload.counted), day: dayOf(payload.date) };
  }
  return { labelKey, amount: minorUnits(payload.amount), day: dayOf(payload.date) };
}

/**
 * The words the manager typed with it, when there are any: what tells two
 * fuel purchases of the same amount on the same day apart.
 */
export function detailOf(operation: { kind: string; payload: unknown }): string | null {
  const payload = (operation.payload ?? {}) as Record<string, unknown>;
  if (
    operation.kind === "revenue_with_takings_cost" ||
    operation.kind === "correct_revenue_with_takings_cost"
  ) {
    const cost = payload.takingsCost;
    if (typeof cost === "object" && cost !== null && !Array.isArray(cost)) {
      const description = (cost as Record<string, unknown>).description;
      if (typeof description === "string" && description.trim() !== "") return description.trim();
    }
  }
  // Cast and fall back, as `describeOperation` does: an item can have sat on
  // the device through a release that retired its kind, and that item still
  // has to describe itself rather than throw.
  for (const field of DETAIL_FIELDS[operation.kind as QueuedOperationDraft["kind"]] ?? []) {
    const value = payload[field];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

/**
 * What kind of document a photograph is, in the manager's words.
 *
 * A MIME type is what the browser calls it; nobody photographing a receipt
 * thinks of it as `image/jpeg`. A type this release does not know is still an
 * attachment.
 */
export function attachmentLabelKey(contentType: unknown): AttachmentLabelKey {
  if (contentType === "application/pdf") return "attachment.pdf";
  if (typeof contentType === "string" && contentType.startsWith("image/")) {
    return "attachment.photo";
  }
  return "attachment.one";
}

export function describeAttachment(item: {
  day?: unknown;
  contentType?: unknown;
}): QueuedItemDescription {
  return { labelKey: attachmentLabelKey(item.contentType), amount: null, day: dayOf(item.day) };
}

/** Whether a waiting photograph documents exactly that record. */
export function documents(
  photo: { readonly subject: Readonly<Record<string, string>> },
  subject: Readonly<Record<string, string>>,
): boolean {
  const wanted = Object.entries(subject);
  return (
    wanted.length === Object.keys(photo.subject).length &&
    wanted.every(([field, value]) => photo.subject[field] === value)
  );
}

/** The subject fields that name a record of a kind the queue also carries. */
const DOCUMENTED_KINDS: Readonly<Record<string, QueuedOperationDraft["kind"]>> = {
  expenseId: "expense",
  revenueId: "revenue",
};

/**
 * The kind of entry a photograph documents, when it is one a screen of entries
 * lists; `null` for a motorcycle's papers, a driver's licence or a partner's
 * transfer receipt, which are shown beside their record instead.
 */
export function documentedKind(subject: unknown): QueuedOperationDraft["kind"] | null {
  if (subject === null || typeof subject !== "object") return null;
  const fields = Object.keys(subject);
  return fields.length === 1 ? (DOCUMENTED_KINDS[fields[0]!] ?? null) : null;
}

function minorUnits(value: unknown): number | null {
  return Number.isSafeInteger(value) ? (value as number) : null;
}

function dayOf(value: unknown): BusinessDay | null {
  return businessDayOrNull(value);
}
