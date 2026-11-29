import {
  type Account,
  type BusinessDay,
  type DayEntry,
  DebtType,
  ExpenseCategory,
  isMemberOf,
  paysForStandDown,
} from "@mtm/domain";
import type { QueuedOperationDraft } from "@mtm/domain/validation";
import {
  type Prepared,
  nonNegativeAmount,
  optionalText,
  positiveAmount,
} from "@/lib/offline/use-queued-submit";

/**
 * What a new entry sends through the on-device queue, built from what its
 * form holds: an expense (the full form and the quick one at the pump), a
 * debt, a repayment, a movement between the accounts, and a day's takings
 * from its card.
 *
 * The form's own checks first — an amount above zero, the words a record
 * cannot do without — then the payload, for the mutation id the queue mints
 * (`Prepared`). The text is read as typed: an amount in major units, an empty
 * select as "". The server's schema refuses the same things; checked here, a
 * refusal lands beside its field while the form is still open, rather than on
 * replay, where no form is there to hand it back to.
 */

export interface ExpenseEntry {
  readonly day: string;
  readonly amountText: string;
  readonly category: ExpenseCategory;
  readonly account: Account;
  /** "" for a general cost, attached to no motorcycle. */
  readonly motorcycleId: string;
  readonly description: string;
  /** "" for none: the quick form leaves it to the expense's own page. */
  readonly supplier: string;
  /**
   * The immobilisation a repair, its parts or a service paid for; "" or
   * absent for none. Sent only while the entry is still a repair cost of a
   * motorcycle, so a category changed after choosing it sends nothing stale.
   */
  readonly standDownId?: string;
  /** The cost is owed, not paid from an account today. */
  readonly onCredit?: boolean;
  /** When the supplier bill is due, if known. */
  readonly dueOn?: string;
}

/** A cost paid out: it needs its amount and the words that say what it was. */
export function prepareExpense(form: ExpenseEntry): Prepared {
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
      kind: "expense",
      payload: {
        clientMutationId,
        date: form.day,
        category: form.category,
        amount,
        ...(onCredit ? { onCredit: true } : { account: form.account }),
        motorcycleId: form.motorcycleId === "" ? null : form.motorcycleId,
        description,
        supplier: optionalText(form.supplier),
        ...(onCredit && form.dueOn ? { dueOn: form.dueOn } : {}),
        ...paidForStandDown(form),
      },
    }),
  };
}

/**
 * The immobilisation field of an expense payload, when it still holds: a
 * repair cost (`paysForStandDown`) of the motorcycle it names. Shared with the
 * correction's payload, which keeps the link its record had.
 */
export function paidForStandDown(form: {
  readonly category: string;
  readonly motorcycleId: string;
  readonly standDownId?: string;
}): { readonly standDownId?: string } {
  const holds =
    form.standDownId &&
    form.motorcycleId !== "" &&
    isMemberOf(ExpenseCategory, form.category) &&
    paysForStandDown(form.category);
  return holds ? { standDownId: form.standDownId } : {};
}

export interface DebtEntry {
  readonly type: DebtType;
  /** The supplier, for a supplier balance; ignored for an advance. */
  readonly counterparty: string;
  readonly amountText: string;
  readonly contractedOn: string;
  /** "" for no due date. */
  readonly dueOn: string;
  readonly description: string;
  /** The driver: the party of an advance, optional on a supplier balance. */
  readonly driverId: string;
  /** The account an advance leaves; a supplier balance moves no cash on the day. */
  readonly account: Account;
}

/**
 * A debt opened: a balance owed to a supplier names the supplier, an advance
 * names its driver — never a typed copy of the name, which would outlive the
 * driver's anonymisation — and the account the cash left.
 */
export function prepareDebt(form: DebtEntry): Prepared {
  const isAdvance = form.type === DebtType.DRIVER_LOAN;
  const counterparty = form.counterparty.trim();
  if (!isAdvance && counterparty === "") {
    return { errors: { counterparty: "common.requiredField" } };
  }
  const amount = positiveAmount(form.amountText);
  if (typeof amount !== "number") return { errors: { initialAmount: amount.messageKey } };
  if (isAdvance && form.driverId === "") return { errors: { driverId: "common.requiredField" } };
  const common = {
    initialAmount: amount,
    contractedOn: form.contractedOn,
    dueOn: form.dueOn === "" ? null : form.dueOn,
    description: optionalText(form.description),
  };
  return {
    build: (clientMutationId) => ({
      kind: "debt",
      payload: isAdvance
        ? {
            ...common,
            clientMutationId,
            type: DebtType.DRIVER_LOAN,
            counterparty: null,
            driverId: form.driverId,
            account: form.account,
          }
        : {
            ...common,
            clientMutationId,
            type: form.type,
            counterparty,
            driverId:
              form.type === DebtType.CASH_LOAN || form.driverId === "" ? null : form.driverId,
            ...(form.type === DebtType.CASH_LOAN ? { account: form.account } : {}),
          },
    }),
  };
}

export interface RepaymentEntry {
  readonly debtId: string;
  readonly day: string;
  readonly amountText: string;
  readonly account: Account;
  readonly note: string;
}

/** A repayment on a debt: an advance brought back, or a supplier paid down. */
export function prepareRepayment(form: RepaymentEntry): Prepared {
  const amount = positiveAmount(form.amountText);
  if (typeof amount !== "number") return { errors: { amount: amount.messageKey } };
  return {
    build: (clientMutationId) => ({
      kind: "repayment",
      payload: {
        clientMutationId,
        debtId: form.debtId,
        date: form.day,
        amount,
        account: form.account,
        note: optionalText(form.note),
      },
    }),
  };
}

export interface TransferEntry {
  readonly day: string;
  readonly amountText: string;
  readonly from: Account;
  readonly to: Account;
  readonly label: string;
}

/** Money moved between the two accounts: it says why, and goes somewhere else. */
export function prepareTransfer(form: TransferEntry): Prepared {
  const amount = positiveAmount(form.amountText);
  if (typeof amount !== "number") return { errors: { amount: amount.messageKey } };
  const label = form.label.trim();
  if (label === "") return { errors: { label: "common.requiredField" } };
  if (form.from === form.to) return { errors: { to: "validation.sameAccountTransfer" } };
  return {
    build: (clientMutationId) => ({
      kind: "transfer",
      payload: { clientMutationId, date: form.day, amount, from: form.from, to: form.to, label },
    }),
  };
}

export interface CashCountEntry {
  readonly day: string;
  readonly account: Account;
  readonly countedText: string;
  readonly note: string;
  /**
   * What the page showed as the books: used to ask for a reason before the
   * entry waits on the device. The server reads the books again on arrival.
   */
  readonly bookBalance: number;
}

/**
 * Counting one account: the drawer, and a reason when it differs from the
 * books the form was shown. Through the queue so an evening without signal
 * still reconciles once the network returns.
 */
export function prepareCashCount(form: CashCountEntry): Prepared {
  const counted = nonNegativeAmount(form.countedText);
  if (typeof counted !== "number") return { errors: { counted: counted.messageKey } };
  const note = optionalText(form.note);
  if (counted !== form.bookBalance && note === null) {
    return { errors: { note: "validation.cashCountReason" } };
  }
  return {
    build: (clientMutationId) => ({
      kind: "cash_count",
      payload: {
        clientMutationId,
        date: form.day,
        account: form.account,
        counted,
        note,
      },
    }),
  };
}

/**
 * A motorcycle's day, from its card. Nothing is left to refuse here: the slip
 * has already applied the writer's rules (`entryRefusal`), and a one-tap entry
 * is one of the entries it suggests.
 *
 * Takings that collect an advance go as a kind of their own,
 * `revenue_with_retention`: a server that did not know the retention would
 * refuse the kind by name, and the device would keep it, rather than drop the
 * field and record the takings alone.
 */
export function prepareTakings(
  motorcycleId: string,
  day: BusinessDay,
  entry: DayEntry,
): { readonly build: (clientMutationId: string) => QueuedOperationDraft } {
  return {
    build: (clientMutationId) => {
      const payload = {
        clientMutationId,
        motorcycleId,
        date: day,
        amount: entry.amount,
        type: entry.type,
        reason: entry.reason,
        note: entry.note,
      };
      if (entry.retention) {
        return {
          kind: "revenue_with_retention",
          payload: {
            ...payload,
            retention: {
              debtId: entry.retention.debtId,
              amount: entry.retention.amount,
              account: entry.retention.account,
            },
          },
        };
      }
      if (entry.takingsCost) {
        return {
          kind: "revenue_with_takings_cost",
          payload: {
            ...payload,
            takingsCost: entry.takingsCost,
            ...(entry.arrears ? { arrears: entry.arrears } : {}),
          },
        };
      }
      if (entry.arrears) {
        return {
          kind: "revenue_with_arrears",
          payload: { ...payload, arrears: entry.arrears },
        };
      }
      return { kind: "revenue", payload };
    },
  };
}
