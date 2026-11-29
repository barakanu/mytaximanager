import { describe, expect, it } from "vitest";
import { refusal } from "./test/refusal";
import { Account, LedgerEntryKind } from "./enums";
import {
  draftContributionEntry,
  draftExpenseEntry,
  draftLoanEntry,
  draftPayoutEntry,
  draftRepaymentEntry,
  draftReversalEntry,
  draftRevenueEntries,
  draftSaleEntry,
  draftTransferEntries,
} from "./ledger";
import { toBusinessDay } from "./calendar/business-day";

describe("entries drafted from a day's takings", () => {
  it("feeds both accounts on a full day", () => {
    const entries = draftRevenueEntries({
      id: "r1",
      date: toBusinessDay("2026-09-07"),
      cashShare: 5000,
      maintenanceShare: 1000,
    });
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      account: Account.CASH,
      amount: 5000,
      kind: LedgerEntryKind.REVENUE,
      revenueId: "r1",
    });
    expect(entries[1]).toMatchObject({ account: Account.MAINTENANCE_FUND, amount: 1000 });
  });

  it("writes to cash only when nothing is set aside", () => {
    const entries = draftRevenueEntries({
      id: "r2",
      date: toBusinessDay("2026-09-07"),
      cashShare: 3000,
      maintenanceShare: 0,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.account).toBe(Account.CASH);
  });

  it("writes nothing for a day without revenue", () => {
    // The row exists to carry its reason, not to move an account.
    expect(
      draftRevenueEntries({
        id: "r3",
        date: toBusinessDay("2026-09-07"),
        cashShare: 0,
        maintenanceShare: 0,
      }),
    ).toEqual([]);
  });
});

describe("capital coming back and going out", () => {
  it("puts a sold motorcycle's price into the account it was received into", () => {
    const entry = draftSaleEntry({
      id: "s1",
      date: toBusinessDay("2026-09-07"),
      amount: 300_000,
      account: Account.MAINTENANCE_FUND,
    });
    expect(entry).toEqual({
      account: Account.MAINTENANCE_FUND,
      amount: 300_000,
      date: toBusinessDay("2026-09-07"),
      kind: LedgerEntryKind.SALE,
      saleId: "s1",
    });
  });

  it("takes a partner's payout out of the account it was paid from", () => {
    const entry = draftPayoutEntry({
      id: "p1",
      date: toBusinessDay("2026-09-07"),
      amount: 150_000,
      account: Account.CASH,
    });
    expect(entry).toEqual({
      account: Account.CASH,
      amount: -150_000,
      date: toBusinessDay("2026-09-07"),
      kind: LedgerEntryKind.PAYOUT,
      payoutId: "p1",
    });
  });

  it("refuses a sale or a payout that moves nothing, or moves it the wrong way", () => {
    const base = { id: "x", date: toBusinessDay("2026-09-07"), account: Account.CASH };
    for (const draft of [draftSaleEntry, draftPayoutEntry]) {
      expect(() => draft({ ...base, amount: 0 })).toThrow(refusal("validation.amountPositive"));
      expect(() => draft({ ...base, amount: -1 })).toThrow(refusal("validation.amountPositive"));
    }
  });

  it("reverses a sale or a payout on the record it came from", () => {
    const sale = draftReversalEntry(
      {
        id: "l1",
        account: Account.CASH,
        amount: 300_000,
        kind: LedgerEntryKind.SALE,
        saleId: "s1",
      },
      toBusinessDay("2026-09-10"),
    );
    const payout = draftReversalEntry(
      {
        id: "l2",
        account: Account.CASH,
        amount: -150_000,
        kind: LedgerEntryKind.PAYOUT,
        payoutId: "p1",
      },
      toBusinessDay("2026-09-10"),
    );
    expect(sale).toMatchObject({ amount: -300_000, saleId: "s1", reversesId: "l1" });
    expect(payout).toMatchObject({ amount: 150_000, payoutId: "p1", reversesId: "l2" });
  });
});

describe("outgoing entries", () => {
  it("records an expense as a negative amount on the chosen account", () => {
    const entry = draftExpenseEntry({
      id: "e1",
      date: toBusinessDay("2026-09-07"),
      amount: 15_000,
      account: Account.MAINTENANCE_FUND,
    });
    expect(entry.amount).toBe(-15_000);
    expect(entry.account).toBe(Account.MAINTENANCE_FUND);
  });

  it("rejects a zero or negative expense", () => {
    const base = { id: "e2", date: toBusinessDay("2026-09-07"), account: Account.CASH };
    expect(() => draftExpenseEntry({ ...base, amount: 0 })).toThrow(
      refusal("validation.amountPositive"),
    );
    expect(() => draftExpenseEntry({ ...base, amount: -5 })).toThrow(
      refusal("validation.amountPositive"),
    );
  });

  it("records a debt repayment as a negative amount", () => {
    const entry = draftRepaymentEntry({
      id: "rp1",
      date: toBusinessDay("2026-09-04"),
      amount: 100_000,
      account: Account.CASH,
      cashFlow: "out",
    });
    expect(entry.amount).toBe(-100_000);
    expect(entry.kind).toBe(LedgerEntryKind.REPAYMENT);
  });

  it("records collecting a driver advance as cash coming back in", () => {
    const entry = draftRepaymentEntry({
      id: "rp2",
      date: toBusinessDay("2026-09-04"),
      amount: 40_000,
      account: Account.CASH,
      cashFlow: "in",
    });
    expect(entry.amount).toBe(40_000);
    expect(entry.kind).toBe(LedgerEntryKind.REPAYMENT);
  });

  it("records granting an advance as a LOAN leaving the box", () => {
    const entry = draftLoanEntry({
      debtId: "d1",
      date: toBusinessDay("2026-09-04"),
      amount: 80_000,
      account: Account.CASH,
      cashFlow: "out",
    });
    expect(entry).toMatchObject({
      amount: -80_000,
      kind: LedgerEntryKind.LOAN,
      debtId: "d1",
    });
  });

  it("records a cash loan as a LOAN arriving in the box", () => {
    const entry = draftLoanEntry({
      debtId: "d2",
      date: toBusinessDay("2026-09-04"),
      amount: 80_000,
      account: Account.CASH,
      cashFlow: "in",
    });
    expect(entry).toMatchObject({
      amount: 80_000,
      kind: LedgerEntryKind.LOAN,
      debtId: "d2",
    });
  });
});

describe("contribution", () => {
  it("credits cash", () => {
    expect(
      draftContributionEntry({
        id: "c1",
        date: toBusinessDay("2026-09-06"),
        amount: 300_002,
      }),
    ).toMatchObject({
      account: Account.CASH,
      amount: 300_002,
      kind: LedgerEntryKind.CONTRIBUTION,
      contributionId: "c1",
    });
  });

  it("rejects a zero contribution", () => {
    expect(() =>
      draftContributionEntry({ id: "c2", date: toBusinessDay("2026-09-06"), amount: 0 }),
    ).toThrow(refusal("validation.amountPositive"));
  });
});

describe("transfer between accounts", () => {
  it("produces two opposite legs sharing one group", () => {
    // The common case: topping up a half day from the maintenance fund.
    const entries = draftTransferEntries({
      date: toBusinessDay("2026-01-13"),
      amount: 2000,
      from: Account.MAINTENANCE_FUND,
      to: Account.CASH,
      note: "Half-day top-up",
      groupId: "g1",
    });
    expect(entries).toHaveLength(2);
    expect(entries[0]!.amount).toBe(-2000);
    expect(entries[1]!.amount).toBe(2000);
    expect(entries[0]!.groupId).toBe(entries[1]!.groupId);
    // A transfer neither creates nor destroys money.
    expect(entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
  });

  it("rejects a transfer from an account to itself", () => {
    expect(() =>
      draftTransferEntries({
        date: toBusinessDay("2026-01-13"),
        amount: 2000,
        from: Account.CASH,
        to: Account.CASH,
        note: "x",
        groupId: "g2",
      }),
    ).toThrow(expect.objectContaining({ messageKey: "validation.sameAccountTransfer" }));
  });
});

describe("reversal", () => {
  it("produces the exact opposite entry on the same account", () => {
    const entry = draftReversalEntry(
      {
        id: "e1",
        account: Account.CASH,
        amount: 5000,
        kind: LedgerEntryKind.REVENUE,
        revenueId: "r1",
      },
      toBusinessDay("2026-09-10"),
    );
    expect(entry.amount).toBe(-5000);
    expect(entry.account).toBe(Account.CASH);
    expect(entry.reversesId).toBe("e1");
    expect(entry.kind).toBe(LedgerEntryKind.REVERSAL);
    // Source links are kept, so the journal still shows what was cancelled.
    expect(entry.revenueId).toBe("r1");
  });

  it("keeps a movement's group, so a voided transfer still reads as one", () => {
    const entry = draftReversalEntry(
      {
        id: "e1",
        account: Account.CASH,
        amount: -5000,
        kind: LedgerEntryKind.TRANSFER,
        groupId: "g1",
      },
      toBusinessDay("2026-09-10"),
    );
    expect(entry.groupId).toBe("g1");
    expect(entry.amount).toBe(5000);
  });

  it("carries the correction date, not the original entry's", () => {
    // A balance already reported for a past date must never change afterwards.
    const entry = draftReversalEntry(
      { id: "e1", account: Account.CASH, amount: 5000, kind: LedgerEntryKind.ADJUSTMENT },
      toBusinessDay("2026-09-10"),
    );
    expect(entry.date).toBe("2026-09-10");
  });
});

describe("what a reversal refuses", () => {
  const day = toBusinessDay("2026-09-10");

  it("never reverses a reversal: the document is voided instead", () => {
    const reversal = { id: "e2", account: Account.CASH, amount: -5000 };
    expect(() => draftReversalEntry({ ...reversal, kind: LedgerEntryKind.REVERSAL }, day)).toThrow(
      refusal("errors.INTERNAL"),
    );
  });

  it("never reverses a line that moved nothing", () => {
    expect(() =>
      draftReversalEntry(
        { id: "e1", account: Account.CASH, amount: 0, kind: LedgerEntryKind.ADJUSTMENT },
        day,
      ),
    ).toThrow(refusal("errors.INTERNAL"));
  });

  it("never drafts a fraction, going out or coming back", () => {
    expect(() =>
      draftReversalEntry(
        { id: "e1", account: Account.CASH, amount: 10.5, kind: LedgerEntryKind.ADJUSTMENT },
        day,
      ),
    ).toThrow(refusal("validation.amountInteger"));
  });
});

// Every other draft refuses a fraction in `ledger.property.test.ts`, over any
// amount; a day's takings split into two shares, and either can be the one.
describe("a day's takings, in two shares", () => {
  const base = { id: "x", date: toBusinessDay("2026-09-07") };

  it("refuses a fraction in either share", () => {
    expect(() =>
      draftRevenueEntries({ ...base, cashShare: 5000.5, maintenanceShare: 1000 }),
    ).toThrow(refusal("validation.amountInteger"));
    expect(() =>
      draftRevenueEntries({ ...base, cashShare: 5000, maintenanceShare: 999.5 }),
    ).toThrow(refusal("validation.amountInteger"));
  });
});
