import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Account, LedgerEntryKind, membersOf } from "./enums";
import { type DraftLedgerEntry, draftReversalEntry, draftRevenueEntries } from "./ledger";
import {
  draftContributionEntry,
  draftExpenseEntry,
  draftLoanEntry,
  draftPayoutEntry,
  draftRepaymentEntry,
  draftSaleEntry,
  draftTransferEntries,
} from "./ledger";
import { amount, businessDay, fraction, positiveAmount } from "./test/arbitraries";
import { refusal } from "./test/refusal";

/**
 * The journal's two promises, over every amount: a line is always a whole
 * number of minor units, and a reversal cancels exactly what it reverses.
 */

const account = fc.constantFrom(...membersOf(Account));

/** Every way a movement is drafted, each from one amount. */
const DRAFTS: ReadonlyArray<
  readonly [
    string,
    (value: number, on: DraftLedgerEntry["date"], into: Account) => DraftLedgerEntry[],
  ]
> = [
  [
    "an expense",
    (value, date, into) => [draftExpenseEntry({ id: "e", date, amount: value, account: into })],
  ],
  ["a contribution", (value, date) => [draftContributionEntry({ id: "c", date, amount: value })]],
  [
    "a sale",
    (value, date, into) => [draftSaleEntry({ id: "s", date, amount: value, account: into })],
  ],
  [
    "a payout",
    (value, date, into) => [draftPayoutEntry({ id: "p", date, amount: value, account: into })],
  ],
  [
    "a loan",
    (value, date, into) => [
      draftLoanEntry({ debtId: "d", date, amount: value, account: into, cashFlow: "out" }),
    ],
  ],
  [
    "a repayment out",
    (value, date, into) => [
      draftRepaymentEntry({ id: "r", date, amount: value, account: into, cashFlow: "out" }),
    ],
  ],
  [
    "a repayment in",
    (value, date, into) => [
      draftRepaymentEntry({ id: "r", date, amount: value, account: into, cashFlow: "in" }),
    ],
  ],
  [
    "a transfer",
    (value, date, from) =>
      draftTransferEntries({
        date,
        amount: value,
        from,
        to: from === Account.CASH ? Account.MAINTENANCE_FUND : Account.CASH,
        note: "top-up",
        groupId: "g",
      }),
  ],
];

const sum = (lines: readonly { amount: number }[]) =>
  lines.reduce((total, line) => total + line.amount, 0);

describe("every draft", () => {
  it.each(DRAFTS)("of %s moves the whole amount, in whole minor units", (_name, draft) => {
    fc.assert(
      fc.property(positiveAmount, businessDay, account, (value, date, into) => {
        const lines = draft(value, date, into);
        for (const line of lines) {
          expect(Number.isInteger(line.amount)).toBe(true);
          expect(Math.abs(line.amount)).toBe(value);
          expect(line.date).toBe(date);
        }
      }),
    );
  });

  it.each(DRAFTS)("of %s refuses a fraction and a movement of nothing", (_name, draft) => {
    fc.assert(
      fc.property(
        fraction.filter((value) => value > 0),
        businessDay,
        account,
        (value, date, into) => {
          expect(() => draft(value, date, into)).toThrow(refusal("validation.amountInteger"));
        },
      ),
    );
    expect(() => draft(0, "2026-09-07" as DraftLedgerEntry["date"], Account.CASH)).toThrow(
      refusal("validation.amountPositive"),
    );
  });

  it("of a transfer creates and destroys nothing", () => {
    fc.assert(
      fc.property(positiveAmount, businessDay, account, (value, date, from) => {
        expect(sum(DRAFTS[7]![1](value, date, from))).toBe(0);
      }),
    );
  });

  it("of a day's takings feeds the two accounts with its two shares", () => {
    fc.assert(
      fc.property(amount, amount, businessDay, (cashShare, maintenanceShare, date) => {
        const lines = draftRevenueEntries({ id: "t", date, cashShare, maintenanceShare });
        expect(sum(lines)).toBe(cashShare + maintenanceShare);
        expect(lines.every((line) => line.amount > 0)).toBe(true);
      }),
    );
  });
});

describe("every reversal", () => {
  it.each(DRAFTS)("of %s cancels each line exactly, on its own account", (_name, draft) => {
    fc.assert(
      fc.property(
        positiveAmount,
        businessDay,
        businessDay,
        account,
        (value, date, correctedOn, into) => {
          const lines = draft(value, date, into);
          const reversals = lines.map((line, index) =>
            draftReversalEntry({ ...line, id: `l${index}` }, correctedOn),
          );
          expect(sum([...lines, ...reversals])).toBe(0);
          reversals.forEach((reversal, index) => {
            const line = lines[index]!;
            expect(reversal.amount).toBe(-line.amount);
            expect(reversal.account).toBe(line.account);
            expect(reversal.kind).toBe(LedgerEntryKind.REVERSAL);
            expect(reversal.reversesId).toBe(`l${index}`);
            expect(reversal.date).toBe(correctedOn);
            expect(reversal.groupId).toBe(line.groupId);
          });
        },
      ),
    );
  });

  it("is itself never reversed", () => {
    fc.assert(
      fc.property(positiveAmount, businessDay, (value, date) => {
        const reversal = draftReversalEntry(
          { id: "l", account: Account.CASH, amount: value, kind: LedgerEntryKind.ADJUSTMENT },
          date,
        );
        expect(() => draftReversalEntry({ ...reversal, id: "r" }, date)).toThrow(
          refusal("errors.INTERNAL"),
        );
      }),
    );
  });
});
