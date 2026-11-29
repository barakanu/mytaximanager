/**
 * The ledger.
 *
 * Two accounts coexist: the cash box, which accumulates operating proceeds, and
 * the maintenance fund, fed on every full working day and spent on repairs.
 *
 * No balance is stored anywhere. An account's balance is always the sum of its
 * entries. That makes it structurally impossible for a stated balance to drift
 * from the detail behind it.
 *
 * The journal is append-only: a mistake is never fixed by editing an entry, but
 * by adding its opposite. History therefore stays reconstructible at any date.
 *
 * Entries carry no translated wording. Each one points at the row that caused
 * it, and the label shown to a reader is composed at display time from the
 * entry's kind and that source. A transfer's label, a manual adjustment's
 * reason and the reason a cash count gives for its gap are the notes a line
 * keeps, because those words are the record's own.
 */

import { Account, LedgerEntryKind } from "./enums";
import type { BusinessDay } from "./calendar/business-day";
import { DomainRefusal, type RuleBreach, refuseFirst } from "./errors";
import { assertAmount } from "./money/amount";

/**
 * The row a line was caused by, one column per kind of document. A LOAN
 * disbursement (and its reversal) carries `debtId`; a repayment carries
 * `repaymentId`, never `debtId`.
 */
const SOURCE_LINK_KEYS = [
  "revenueId",
  "expenseId",
  "contributionId",
  "repaymentId",
  "debtId",
  "saleId",
  "payoutId",
  "cashCountId",
] as const;

type SourceLinks = { readonly [Key in (typeof SOURCE_LINK_KEYS)[number]]?: string };

/** An entry ready to be persisted. The amount is signed: + in, − out. */
export interface DraftLedgerEntry extends SourceLinks {
  readonly account: Account;
  readonly amount: number;
  readonly date: BusinessDay;
  readonly kind: LedgerEntryKind;
  readonly note?: string;
  readonly groupId?: string;
  readonly reversesId?: string;
}

// ------------------------------------------------------------------- Drafting

/**
 * Entries produced by a day's takings: up to two rows, one per account fed.
 *
 * A day without revenue produces no entry at all — the row exists to carry its
 * reason, not to move an account.
 */
export function draftRevenueEntries(revenue: {
  id: string;
  date: BusinessDay;
  cashShare: number;
  maintenanceShare: number;
}): DraftLedgerEntry[] {
  assertAmount(revenue.cashShare, "A revenue's cash share");
  assertAmount(revenue.maintenanceShare, "A revenue's maintenance share");
  const entries: DraftLedgerEntry[] = [];

  if (revenue.cashShare > 0) {
    entries.push({
      account: Account.CASH,
      amount: revenue.cashShare,
      date: revenue.date,
      kind: LedgerEntryKind.REVENUE,
      revenueId: revenue.id,
    });
  }
  if (revenue.maintenanceShare > 0) {
    entries.push({
      account: Account.MAINTENANCE_FUND,
      amount: revenue.maintenanceShare,
      date: revenue.date,
      kind: LedgerEntryKind.REVENUE,
      revenueId: revenue.id,
    });
  }
  return entries;
}

export function draftExpenseEntry(expense: {
  id: string;
  date: BusinessDay;
  amount: number;
  account: Account;
}): DraftLedgerEntry {
  assertAmount(expense.amount, "An expense", { positive: true });
  return {
    account: expense.account,
    amount: -expense.amount,
    date: expense.date,
    kind: LedgerEntryKind.EXPENSE,
    expenseId: expense.id,
  };
}

export function draftContributionEntry(contribution: {
  id: string;
  date: BusinessDay;
  amount: number;
}): DraftLedgerEntry {
  assertAmount(contribution.amount, "A contribution", { positive: true });
  return {
    account: Account.CASH,
    amount: contribution.amount,
    date: contribution.date,
    kind: LedgerEntryKind.CONTRIBUTION,
    contributionId: contribution.id,
  };
}

/**
 * Money received for a motorcycle that left the fleet.
 *
 * Capital coming back rather than takings: its own kind, so no report mistakes
 * the price of a motorcycle for a good day on the road.
 */
export function draftSaleEntry(sale: {
  id: string;
  date: BusinessDay;
  amount: number;
  account: Account;
}): DraftLedgerEntry {
  assertAmount(sale.amount, "A sale", { positive: true });
  return {
    account: sale.account,
    amount: sale.amount,
    date: sale.date,
    kind: LedgerEntryKind.SALE,
    saleId: sale.id,
  };
}

/**
 * The gap a cash count posts: the drawer minus the books, on that account.
 *
 * Nothing is drafted when the drawer matches — a line of zero is not an
 * adjustment, and the count itself is the record that the two agreed. The
 * line names the count and carries its reason; it is not a manual adjustment,
 * which is grouped and has no count.
 */
export function draftCashCountEntry(count: {
  id: string;
  date: BusinessDay;
  account: Account;
  variance: number;
  note: string;
}): DraftLedgerEntry {
  assertAmount(count.variance, "A cash count's gap", { signed: true });
  if (count.variance === 0) {
    throw new DomainRefusal("errors.INTERNAL", "A cash count that matches the books posts no line");
  }
  return {
    account: count.account,
    amount: count.variance,
    date: count.date,
    kind: LedgerEntryKind.ADJUSTMENT,
    note: count.note,
    cashCountId: count.id,
  };
}

/** Money leaving an account for a partner. */
export function draftPayoutEntry(payout: {
  id: string;
  date: BusinessDay;
  amount: number;
  account: Account;
}): DraftLedgerEntry {
  assertAmount(payout.amount, "A payout", { positive: true });
  return {
    account: payout.account,
    amount: -payout.amount,
    date: payout.date,
    kind: LedgerEntryKind.PAYOUT,
    payoutId: payout.id,
  };
}

/**
 * Cash moving as a debt is opened: out as an advance to a driver, in as a
 * cash loan.
 *
 * Opening a DRIVER_LOAN without this entry would leave the cash box untouched
 * while the outstanding figure still grew — and the capital screen would read
 * the advance as a liability rather than a receivable. Opening a CASH_LOAN
 * without it would leave the box short of money that did arrive, while the
 * outstanding figure still grew.
 */
export function draftLoanEntry(loan: {
  debtId: string;
  date: BusinessDay;
  amount: number;
  account: Account;
  /** `out` grants an advance; `in` records money borrowed. */
  cashFlow: "out" | "in";
}): DraftLedgerEntry {
  assertAmount(loan.amount, "A loan", { positive: true });
  return {
    account: loan.account,
    amount: loan.cashFlow === "out" ? -loan.amount : loan.amount,
    date: loan.date,
    kind: LedgerEntryKind.LOAN,
    debtId: loan.debtId,
  };
}

/**
 * A repayment against a debt.
 *
 * A repayment on a liability (a supplier bill or a cash loan) pays cash out.
 * Collecting a driver advance brings cash back in. The sign is chosen here
 * from the debt's type so a single writer cannot quietly reverse the sense of
 * either movement.
 */
export function draftRepaymentEntry(repayment: {
  id: string;
  date: BusinessDay;
  amount: number;
  account: Account;
  /** `out` pays a liability; `in` collects a driver advance. */
  cashFlow: "out" | "in";
}): DraftLedgerEntry {
  assertAmount(repayment.amount, "A repayment", { positive: true });
  return {
    account: repayment.account,
    amount: repayment.cashFlow === "out" ? -repayment.amount : repayment.amount,
    date: repayment.date,
    kind: LedgerEntryKind.REPAYMENT,
    repaymentId: repayment.id,
  };
}

/**
 * What a transfer breaks, stated once for the form, the queue and the writer:
 * a movement from an account to itself moves nothing and says something false.
 */
export function transferBreaches(transfer: { from: Account; to: Account }): RuleBreach[] {
  return transfer.from === transfer.to
    ? [
        {
          field: "to",
          messageKey: "validation.sameAccountTransfer",
          message: "A transfer must connect two different accounts",
        },
      ]
    : [];
}

/**
 * A transfer between the two accounts, as two legs sharing one group id.
 *
 * The common case is topping up a short day from the maintenance fund to reach
 * a round figure in cash. Making it explicit keeps it from hiding inside a
 * split and quietly distorting the maintenance budget.
 */
export function draftTransferEntries(transfer: {
  date: BusinessDay;
  amount: number;
  from: Account;
  to: Account;
  note: string;
  groupId: string;
}): DraftLedgerEntry[] {
  assertAmount(transfer.amount, "A transfer", { positive: true });
  refuseFirst(transferBreaches(transfer));
  const common = {
    date: transfer.date,
    kind: LedgerEntryKind.TRANSFER,
    note: transfer.note,
    groupId: transfer.groupId,
  } as const;
  return [
    { ...common, account: transfer.from, amount: -transfer.amount },
    { ...common, account: transfer.to, amount: transfer.amount },
  ];
}

/**
 * The reversing entry cancelling an existing one.
 *
 * It carries the date of the correction, not that of the original entry: a
 * balance already reported for a past date must never change afterwards. It
 * keeps the original's source links, so the journal still shows what the
 * cancelled movement was about.
 *
 * Only a movement is reversed. A reversal is itself undone by nothing — the
 * document it belongs to is voided, and that reverses the document's own
 * lines — and a line of zero moved nothing there is to cancel; either would be
 * a reader handing over the wrong rows, refused here rather than posted.
 */
export function draftReversalEntry(
  original: {
    readonly id: string;
    readonly account: Account;
    readonly amount: number;
    readonly kind: LedgerEntryKind;
    readonly groupId?: string | null;
    readonly note?: string | null;
  } & { readonly [Key in keyof SourceLinks]?: string | null },
  correctionDay: BusinessDay,
): DraftLedgerEntry {
  assertAmount(original.amount, "A reversed line", { signed: true });
  if (original.kind === LedgerEntryKind.REVERSAL) {
    throw new DomainRefusal("errors.INTERNAL", `Line ${original.id} is a reversal already`);
  }
  if (original.amount === 0) {
    throw new DomainRefusal("errors.INTERNAL", `Line ${original.id} moved nothing to reverse`);
  }
  const links: { -readonly [Key in keyof SourceLinks]?: string } = {};
  for (const key of SOURCE_LINK_KEYS) {
    const value = original[key];
    if (value) links[key] = value;
  }
  return {
    account: original.account,
    amount: -original.amount,
    date: correctionDay,
    kind: LedgerEntryKind.REVERSAL,
    reversesId: original.id,
    ...links,
    // The legs of a voided transfer stay one movement: without the group id,
    // a journal that pairs legs would show its reversal as two unrelated lines.
    ...(original.groupId ? { groupId: original.groupId } : {}),
    ...(original.note ? { note: original.note } : {}),
  };
}

// -------------------------------------------------------------------- Reading

/** Balance of each account, and of both together: always a sum of lines. */
export interface AccountBalances {
  readonly cash: number;
  readonly maintenanceFund: number;
  readonly total: number;
}
