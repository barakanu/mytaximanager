import {
  DebtType,
  RevenueType,
  type ShortfallReason,
  arrearsGap,
  readMajorInput,
  revenueBreaches,
  suggestRevenueType,
  takingsCostBreaches,
  type Account,
  type ExpenseCategory,
} from "@mtm/domain";
import { fleetTerms } from "@/lib/fleet-terms";
import { type Prepared, optionalText, positiveAmount } from "@/lib/offline/use-queued-submit";
import { paidForStandDown } from "./entries";

/**
 * What a queued correction sends, built from what its form holds.
 *
 * A correction voids the live document and writes a successor under the same
 * lineage; on
 * the device it is one queued entry, `correct_<kind>`, that names the record it
 * replaces and carries the comment every correction asks for. These functions
 * are that entry, and nothing else: the form's own checks first, then the
 * payload, built for the mutation id the queue mints (`Prepared`). They read
 * the form's text as typed — an amount in major units, an empty select as "" —
 * so the form holds no rule of its own.
 */

export interface RevenueCorrection {
  readonly id: string;
  readonly motorcycleId: string;
  /** The motorcycle's target, which decides whether the day was full or short. */
  readonly dailyTarget: number;
  readonly day: string;
  readonly amountText: string;
  /** A `ShortfallReason`, or "" for none. */
  readonly shortfall: string;
  readonly note: string;
  /** The driver owes the gap under the target. Absent means the fleet keeps it. */
  readonly owesArrears?: boolean;
  /**
   * A cost paid before the handover. Absent when the day has none and the
   * form did not open one. `open` false on a day that `had` one removes it.
   * The amount above is the notes in hand while it is open, and the whole
   * of the day while it is not.
   */
  readonly takingsCost?: {
    readonly open: boolean;
    readonly had: boolean;
    readonly amountText: string;
    readonly category: string;
    readonly description: string;
  };
}

/**
 * A day's takings put right, refused on the writer's own rules
 * (`revenueBreaches`) against the motorcycle's target: nothing taken is a day
 * with no takings, which needs its reason; a day short of the target needs
 * one too; "other" needs the note that says what it was. Checked here, a short
 * day with no reason is refused beside its field rather than queued and then
 * refused on replay, where no form is open to hand the refusal back to.
 */
export function prepareRevenueCorrection(form: RevenueCorrection, changeReason: string): Prepared {
  // Zero is an answer here — a day with nothing handed over — so the amount is
  // read as written rather than through the positive-amount rule.
  const reading = readMajorInput(form.amountText, fleetTerms().currency);
  if (!reading.ok) return { errors: { amount: reading.messageKey } };
  const notes = reading.minorUnits;
  const costForm = form.takingsCost;
  let cost: { category: ExpenseCategory; amount: number; description: string } | null = null;
  let dropTakingsCost = false;
  if (costForm?.open) {
    const paid = readMajorInput(costForm.amountText, fleetTerms().currency);
    if (!paid.ok) return { errors: { takingsCost: paid.messageKey } };
    const description = costForm.description.trim();
    if (description === "") return { errors: { takingsCost: "common.requiredField" } };
    const category = costForm.category as ExpenseCategory;
    const [breach] = takingsCostBreaches({
      category,
      amount: paid.minorUnits,
      description,
      takings: notes + paid.minorUnits,
    });
    if (breach) return { errors: { takingsCost: breach.messageKey } };
    cost = { category, amount: paid.minorUnits, description };
  } else if (costForm?.had) {
    dropTakingsCost = true;
  }
  const amount = notes + (cost?.amount ?? 0);
  const entry = {
    amount,
    type: amount === 0 ? RevenueType.NONE : suggestRevenueType(amount, form.dailyTarget),
    reason: form.shortfall === "" ? null : (form.shortfall as ShortfallReason),
    note: optionalText(form.note),
  };
  const breaches = revenueBreaches(entry, form.dailyTarget);
  if (breaches.length > 0) {
    // One refusal per field, the first the rules name: what the form shows under it.
    const errors: Record<string, string> = {};
    for (const breach of breaches) errors[breach.field] ??= breach.messageKey;
    return { errors };
  }
  const gap = arrearsGap({
    target: form.dailyTarget,
    handedOver: amount,
    type: entry.type,
    reason: entry.reason,
    owesTarget: true,
  });
  const arrears = form.owesArrears && gap > 0 ? gap : null;
  const kind = cost
    ? "correct_revenue_with_takings_cost"
    : dropTakingsCost
      ? "correct_revenue_with_takings_cost"
      : arrears === null
        ? "correct_revenue"
        : "correct_revenue_with_arrears";
  return {
    build: (clientMutationId) => ({
      kind,
      payload: {
        id: form.id,
        changeReason,
        clientMutationId,
        motorcycleId: form.motorcycleId,
        date: form.day,
        ...entry,
        ...(arrears === null ? {} : { arrears }),
        ...(cost ? { takingsCost: cost } : {}),
        ...(dropTakingsCost ? { dropTakingsCost: true as const } : {}),
      },
    }),
  };
}

export interface ExpenseCorrection {
  readonly id: string;
  readonly day: string;
  readonly amountText: string;
  readonly category: string;
  readonly account: string;
  /** "" for a general cost, attached to no motorcycle. */
  readonly motorcycleId: string;
  readonly description: string;
  readonly supplier: string;
  /** The immobilisation the record paid for, kept while it still holds. */
  readonly standDownId?: string;
  readonly onCredit?: boolean;
  readonly dueOn?: string;
}

/** An expense's money facts put right. It still needs its description. */
export function prepareExpenseCorrection(form: ExpenseCorrection, changeReason: string): Prepared {
  const amount = positiveAmount(form.amountText);
  if (typeof amount !== "number") return { errors: { amount: amount.messageKey } };
  const description = form.description.trim();
  if (description === "") return { errors: { description: "common.requiredField" } };
  const onCredit = form.onCredit === true;
  if (onCredit && form.supplier.trim() === "") {
    return { errors: { supplier: "expense.onCreditNeedsSupplier" } };
  }
  return {
    build: (clientMutationId) => ({
      kind: "correct_expense",
      payload: {
        id: form.id,
        changeReason,
        clientMutationId,
        date: form.day,
        category: form.category as ExpenseCategory,
        amount,
        ...(onCredit ? { onCredit: true } : { account: form.account as Account }),
        motorcycleId: form.motorcycleId === "" ? null : form.motorcycleId,
        description,
        supplier: optionalText(form.supplier),
        ...(onCredit && form.dueOn ? { dueOn: form.dueOn } : {}),
        ...paidForStandDown(form),
      },
    }),
  };
}

export interface RepaymentCorrection {
  readonly id: string;
  readonly debtId: string;
  readonly day: string;
  readonly amountText: string;
  readonly account: string;
  readonly note: string;
}

/** A repayment put right: the amount, the day, the account it was paid from. */
export function prepareRepaymentCorrection(
  form: RepaymentCorrection,
  changeReason: string,
): Prepared {
  const amount = positiveAmount(form.amountText);
  if (typeof amount !== "number") return { errors: { amount: amount.messageKey } };
  return {
    build: (clientMutationId) => ({
      kind: "correct_repayment",
      payload: {
        id: form.id,
        changeReason,
        clientMutationId,
        debtId: form.debtId,
        date: form.day,
        amount,
        account: form.account as Account,
        note: optionalText(form.note),
      },
    }),
  };
}

export interface DebtCorrection {
  readonly id: string;
  /** What the debt is: an advance names a driver and the account it left; a supplier's names the supplier. */
  readonly type: DebtType;
  readonly amountText: string;
  readonly contractedOn: string;
  /** "" for no due date. */
  readonly dueOn: string;
  readonly counterparty: string;
  readonly driverId: string;
  readonly description: string;
  readonly account: string;
}

/**
 * A debt's money facts put right. Its kind stays what it was: an advance to a
 * driver is corrected as one, with its driver and its account, and a balance
 * owed to a supplier as one, with the supplier's name.
 */
export function prepareDebtCorrection(form: DebtCorrection, changeReason: string): Prepared {
  const amount = positiveAmount(form.amountText);
  if (typeof amount !== "number") return { errors: { initialAmount: amount.messageKey } };
  const common = {
    id: form.id,
    changeReason,
    initialAmount: amount,
    contractedOn: form.contractedOn,
    dueOn: form.dueOn === "" ? null : form.dueOn,
    description: optionalText(form.description),
  };
  return {
    build: (clientMutationId) => ({
      kind: "correct_debt",
      payload:
        form.type === DebtType.DRIVER_LOAN
          ? {
              ...common,
              clientMutationId,
              type: DebtType.DRIVER_LOAN,
              counterparty: null,
              driverId: form.driverId,
              account: form.account as Account,
            }
          : {
              ...common,
              clientMutationId,
              type: form.type,
              counterparty: form.counterparty.trim(),
              driverId: null,
              ...(form.type === DebtType.CASH_LOAN ? { account: form.account as Account } : {}),
            },
    }),
  };
}
