import {
  type Account,
  type AccountBalances,
  type CurrencyTerms,
  ExpenseCategory,
  defaultExpenseAccount,
  readMajorInput,
} from "@mtm/domain";

/**
 * Which account an expense is paid from, and what it leaves there: the two
 * questions every form that records an expense asks, once.
 *
 * The account follows the category until the manager picks one — a repair
 * is paid from the maintenance fund, fuel from the cash box
 * (`defaultExpenseAccount`) — and a payment that would take the account below
 * zero is said before it is saved. A warning, never a refusal: a fund that
 * goes negative is a fact the partners should hear about, not a cost the
 * manager could not record.
 */

/** The two balances a form is handed for the day it records. */
export type DayBalances = Pick<AccountBalances, "cash" | "maintenanceFund">;

/** An account a payment would leave below zero, and what it holds before it. */
export interface BelowZero {
  readonly account: Account;
  readonly balance: number;
}

/**
 * Whether paying what was typed, in the fleet's `currency`, from `account`
 * takes it below zero, read against the day's balances. Nothing is said about
 * an amount that does not read as one yet, nor without balances to read
 * against.
 */
export function belowZero(
  amountText: string,
  account: Account,
  balances: DayBalances | null,
  currency: CurrencyTerms,
): BelowZero | null {
  if (!balances) return null;
  const reading = readMajorInput(amountText, currency);
  if ("messageKey" in reading || reading.minorUnits <= 0) return null;
  const balance = account === "CASH" ? balances.cash : balances.maintenanceFund;
  return reading.minorUnits > balance ? { account, balance } : null;
}

/**
 * The account a form shows for `category`: the one the manager picked, once
 * they have, and the category's default until then.
 */
export function paidFrom(category: ExpenseCategory, picked: Account | null): Account {
  return picked ?? defaultExpenseAccount(category);
}

/**
 * The immobilisation an entry names, among those `offered` to it (its
 * motorcycle's, the latest first): the one the manager picked, "" for none,
 * and until they pick — or once what they picked is no longer offered,
 * because the motorcycle or the category changed — the first. Nothing when
 * nothing is offered.
 */
export function chosenStandDown(
  offered: readonly { readonly id: string }[],
  picked: string | null,
): string {
  if (offered.length === 0) return "";
  if (picked === "" || offered.some((standDown) => standDown.id === picked)) return picked ?? "";
  return offered[0]?.id ?? "";
}

/** Whether a category is paid from the fund unless the manager says otherwise: the form says so. */
export function paidFromFundByDefault(category: ExpenseCategory): boolean {
  return defaultExpenseAccount(category) === "MAINTENANCE_FUND";
}

/**
 * What a saved expense leads to, said beside its confirmation: the insurance
 * paid for a motorcycle offers to record its new paper, and an account taken
 * below zero is repeated. Null when there is nothing to add.
 */
export interface SavedFollowUp {
  readonly insurancePaper: {
    readonly motorcycleId: string;
    readonly number: number;
    readonly issuedOn: string;
  } | null;
  readonly belowZero: BelowZero | null;
}

export function savedFollowUp(input: {
  readonly category: ExpenseCategory;
  readonly motorcycle: { readonly id: string; readonly number: number } | null;
  readonly day: string;
  readonly belowZero: BelowZero | null;
}): SavedFollowUp | null {
  const insurancePaper =
    input.category === ExpenseCategory.INSURANCE && input.motorcycle
      ? { motorcycleId: input.motorcycle.id, number: input.motorcycle.number, issuedOn: input.day }
      : null;
  if (!insurancePaper && !input.belowZero) return null;
  return { insurancePaper, belowZero: input.belowZero };
}
