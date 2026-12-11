import { describe, expect, it } from "vitest";
import { Account, DebtType, RevenueType, ShortfallReason } from "@mtm/domain";
import { queuedOperationSchema, type QueuedOperationDraft } from "@mtm/domain/validation";
import type { Prepared } from "@/lib/offline/use-queued-submit";
import {
  prepareDebtCorrection,
  prepareExpenseCorrection,
  prepareRepaymentCorrection,
  prepareRevenueCorrection,
} from "./corrections";

/**
 * A correction is a successor: one queued entry that names the record it
 * replaces, carries the reason every correction asks for and the id the queue
 * minted for it — and that the server's own schema accepts as it is.
 */

const RECORD = "11111111-1111-4111-8111-111111111111";
const MOTORCYCLE = "22222222-2222-4222-8222-222222222222";
const DEBT = "33333333-3333-4333-8333-333333333333";
const DRIVER = "44444444-4444-4444-8444-444444444444";
const MUTATION = "55555555-5555-4555-8555-555555555555";
const REASON = "Typed 6 000 for 60 000";

/** The entry a prepared correction sends, failing the test when it was refused. */
function built(prepared: Prepared, clientMutationId = MUTATION): QueuedOperationDraft {
  if ("errors" in prepared) throw new Error(`refused: ${JSON.stringify(prepared.errors)}`);
  const draft = prepared.build(clientMutationId);
  const parsed = queuedOperationSchema.safeParse(draft);
  expect(parsed.error?.issues ?? []).toEqual([]);
  return draft;
}

function refusal(prepared: Prepared): Readonly<Record<string, string>> {
  if (!("errors" in prepared)) throw new Error("expected a refusal");
  return prepared.errors;
}

describe("prepareRevenueCorrection", () => {
  const takings = {
    id: RECORD,
    motorcycleId: MOTORCYCLE,
    dailyTarget: 6000,
    day: "2026-09-21",
    amountText: "6 000",
    shortfall: "",
    note: "",
  };

  it("replaces the record with a full day's takings under the reason and the queue's id", () => {
    expect(built(prepareRevenueCorrection(takings, REASON))).toEqual({
      kind: "correct_revenue",
      payload: {
        id: RECORD,
        changeReason: REASON,
        clientMutationId: MUTATION,
        motorcycleId: MOTORCYCLE,
        date: "2026-09-21",
        amount: 6000,
        type: RevenueType.FULL_DAY,
        reason: null,
        note: null,
      },
    });
  });

  it("sends the id it is given and nothing else changes between two builds", () => {
    const prepared = prepareRevenueCorrection(takings, REASON);
    const first = built(prepared, MUTATION);
    const second = built(prepared, RECORD);
    expect(second).toEqual({ ...first, payload: { ...first.payload, clientMutationId: RECORD } });
  });

  it("reads a short day as partial takings, with its reason and trimmed note", () => {
    const draft = built(
      prepareRevenueCorrection(
        {
          ...takings,
          amountText: "4000",
          shortfall: ShortfallReason.OTHER,
          note: "  flat tyre  ",
        },
        REASON,
      ),
    );
    expect(draft.payload).toMatchObject({
      amount: 4000,
      type: RevenueType.PARTIAL,
      reason: ShortfallReason.OTHER,
      note: "flat tyre",
    });
  });

  it("accepts nothing handed over as a day with no takings, once it says why", () => {
    const refused = prepareRevenueCorrection({ ...takings, amountText: "0" }, REASON);
    expect(refusal(refused)).toEqual({ reason: "validation.noneNeedsReason" });
    const draft = built(
      prepareRevenueCorrection(
        { ...takings, amountText: "0", shortfall: ShortfallReason.BREAKDOWN },
        REASON,
      ),
    );
    expect(draft.payload).toMatchObject({ amount: 0, type: RevenueType.NONE, reason: "BREAKDOWN" });
  });

  it("refuses a short day with no reason on the reason, as the writer would", () => {
    // The rule the writer refuses on at sync; checked here, the entry is never
    // queued to be refused where no form is open.
    const short = { ...takings, amountText: "4000" };
    expect(refusal(prepareRevenueCorrection(short, REASON))).toEqual({
      reason: "validation.shortfallNeedsReason",
    });
    const draft = built(
      prepareRevenueCorrection({ ...short, shortfall: ShortfallReason.RAIN }, REASON),
    );
    expect(draft.payload).toMatchObject({ amount: 4000, reason: ShortfallReason.RAIN });
  });

  it("asks for the note that says what 'other' was", () => {
    const refused = prepareRevenueCorrection(
      { ...takings, amountText: "0", shortfall: ShortfallReason.OTHER, note: "   " },
      REASON,
    );
    expect(refusal(refused)).toEqual({ note: "validation.otherNeedsNote" });
  });

  it("sends a cost paid before the handover with the correction, and the day as the notes plus the cost", () => {
    const draft = built(
      prepareRevenueCorrection(
        {
          ...takings,
          amountText: "4000",
          takingsCost: {
            open: true,
            had: false,
            amountText: "2000",
            category: "FUEL",
            description: "Full tank",
          },
        },
        REASON,
      ),
    );
    expect(draft).toMatchObject({
      kind: "correct_revenue_with_takings_cost",
      payload: {
        amount: 6000,
        type: RevenueType.FULL_DAY,
        takingsCost: { category: "FUEL", amount: 2000, description: "Full tank" },
      },
    });
  });

  it("says the cost is gone when a day that had one closes the section", () => {
    const draft = built(
      prepareRevenueCorrection(
        {
          ...takings,
          amountText: "4000",
          shortfall: ShortfallReason.OTHER,
          note: "the driver's",
          takingsCost: {
            open: false,
            had: true,
            amountText: "",
            category: "FUEL",
            description: "",
          },
        },
        REASON,
      ),
    );
    expect(draft).toMatchObject({
      kind: "correct_revenue_with_takings_cost",
      payload: { amount: 4000, dropTakingsCost: true },
    });
    expect(draft.payload).not.toHaveProperty("takingsCost");
  });

  it("refuses an amount it cannot read, on the amount", () => {
    expect(
      Object.keys(refusal(prepareRevenueCorrection({ ...takings, amountText: "six" }, REASON))),
    ).toEqual(["amount"]);
  });
});

describe("prepareExpenseCorrection", () => {
  const expense = {
    id: RECORD,
    day: "2026-09-20",
    amountText: "2500",
    category: "FUEL",
    account: Account.MAINTENANCE_FUND,
    motorcycleId: "",
    description: "  Brake pads ",
    supplier: " ",
  };

  it("replaces the expense, a general cost with no supplier, from the fund it was paid from", () => {
    expect(built(prepareExpenseCorrection(expense, REASON))).toEqual({
      kind: "correct_expense",
      payload: {
        id: RECORD,
        changeReason: REASON,
        clientMutationId: MUTATION,
        date: "2026-09-20",
        category: "FUEL",
        amount: 2500,
        account: Account.MAINTENANCE_FUND,
        motorcycleId: null,
        description: "Brake pads",
        supplier: null,
      },
    });
  });

  it("keeps the motorcycle and the supplier it is given", () => {
    const draft = built(
      prepareExpenseCorrection(
        { ...expense, motorcycleId: MOTORCYCLE, supplier: " Garage Curie " },
        REASON,
      ),
    );
    expect(draft.payload).toMatchObject({ motorcycleId: MOTORCYCLE, supplier: "Garage Curie" });
  });

  it("refuses nothing spent and a blank description, each on its field", () => {
    expect(refusal(prepareExpenseCorrection({ ...expense, amountText: "0" }, REASON))).toEqual({
      amount: "validation.amountPositive",
    });
    expect(refusal(prepareExpenseCorrection({ ...expense, description: "  " }, REASON))).toEqual({
      description: "common.requiredField",
    });
  });
});

describe("prepareRepaymentCorrection", () => {
  const repayment = {
    id: RECORD,
    debtId: DEBT,
    day: "2026-09-19",
    amountText: "10 000",
    account: Account.CASH,
    note: "",
  };

  it("replaces the repayment of the same debt", () => {
    expect(built(prepareRepaymentCorrection(repayment, REASON))).toEqual({
      kind: "correct_repayment",
      payload: {
        id: RECORD,
        changeReason: REASON,
        clientMutationId: MUTATION,
        debtId: DEBT,
        date: "2026-09-19",
        amount: 10000,
        account: Account.CASH,
        note: null,
      },
    });
  });

  it("refuses a repayment of nothing", () => {
    expect(
      refusal(prepareRepaymentCorrection({ ...repayment, amountText: "-5" }, REASON)),
    ).toHaveProperty("amount");
  });
});

describe("prepareDebtCorrection", () => {
  const debt = {
    id: RECORD,
    amountText: "150 000",
    contractedOn: "2026-09-01",
    dueOn: "",
    counterparty: " Garage Curie ",
    driverId: DRIVER,
    description: "",
    account: Account.CASH,
  };

  it("keeps an advance an advance: its driver and the account it left, no supplier", () => {
    expect(built(prepareDebtCorrection({ ...debt, type: DebtType.DRIVER_LOAN }, REASON))).toEqual({
      kind: "correct_debt",
      payload: {
        id: RECORD,
        changeReason: REASON,
        clientMutationId: MUTATION,
        type: DebtType.DRIVER_LOAN,
        initialAmount: 150000,
        contractedOn: "2026-09-01",
        dueOn: null,
        description: null,
        counterparty: null,
        driverId: DRIVER,
        account: Account.CASH,
      },
    });
  });

  it("keeps a cash loan a cash loan: its lender and the account it arrived in", () => {
    const draft = built(
      prepareDebtCorrection({ ...debt, type: DebtType.CASH_LOAN, dueOn: "2026-12-31" }, REASON),
    );
    expect(draft.payload).toEqual({
      id: RECORD,
      changeReason: REASON,
      clientMutationId: MUTATION,
      type: DebtType.CASH_LOAN,
      initialAmount: 150000,
      contractedOn: "2026-09-01",
      dueOn: "2026-12-31",
      description: null,
      counterparty: "Garage Curie",
      driverId: null,
      account: Account.CASH,
    });
  });

  it("keeps a supplier's balance a supplier's: its name, no driver, no account", () => {
    const draft = built(
      prepareDebtCorrection({ ...debt, type: DebtType.SUPPLIER, dueOn: "2026-12-31" }, REASON),
    );
    expect(draft.payload).toEqual({
      id: RECORD,
      changeReason: REASON,
      clientMutationId: MUTATION,
      type: DebtType.SUPPLIER,
      initialAmount: 150000,
      contractedOn: "2026-09-01",
      dueOn: "2026-12-31",
      description: null,
      counterparty: "Garage Curie",
      driverId: null,
    });
  });

  it("refuses an amount it cannot read on the initial amount, the field the form names", () => {
    expect(
      Object.keys(
        refusal(
          prepareDebtCorrection({ ...debt, type: DebtType.SUPPLIER, amountText: "" }, REASON),
        ),
      ),
    ).toEqual(["initialAmount"]);
  });
});
