import { describe, expect, it } from "vitest";
import { Account, DebtType, toBusinessDay } from "@mtm/domain";
import { queuedOperationSchema, type QueuedOperationDraft } from "@mtm/domain/validation";
import type { Prepared } from "@/lib/offline/use-queued-submit";
import {
  prepareCashCount,
  prepareDebt,
  prepareExpense,
  prepareRepayment,
  prepareTakings,
  prepareTransfer,
} from "./entries";

/**
 * A new entry is what the server's own schema accepts as it is, sent under
 * the id the queue minted, with blanks as nothing and words trimmed; and the
 * form's own checks refuse, beside the field, what the server would refuse
 * only after the entry had waited on the device.
 */

const MOTORCYCLE = "22222222-2222-4222-8222-222222222222";
const DEBT = "33333333-3333-4333-8333-333333333333";
const DRIVER = "44444444-4444-4444-8444-444444444444";
const MUTATION = "55555555-5555-4555-8555-555555555555";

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

describe("prepareExpense", () => {
  const expense = {
    day: "2026-09-21",
    amountText: "2 500",
    category: "FUEL",
    account: Account.CASH,
    motorcycleId: "",
    description: "  Fuel at the pump ",
    supplier: "  ",
  } as const;

  it("sends a general cost with its words trimmed and no supplier", () => {
    expect(built(prepareExpense(expense))).toEqual({
      kind: "expense",
      payload: {
        clientMutationId: MUTATION,
        date: "2026-09-21",
        category: "FUEL",
        amount: 2_500,
        account: Account.CASH,
        motorcycleId: null,
        description: "Fuel at the pump",
        supplier: null,
      },
    });
  });

  it("keeps the motorcycle and the supplier it is given", () => {
    expect(
      built(prepareExpense({ ...expense, motorcycleId: MOTORCYCLE, supplier: " Garage Curie " }))
        .payload,
    ).toMatchObject({ motorcycleId: MOTORCYCLE, supplier: "Garage Curie" });
  });

  it("names the immobilisation a repair of its motorcycle paid for, and nothing stale", () => {
    const repair = {
      ...expense,
      category: "REPAIR",
      motorcycleId: MOTORCYCLE,
      standDownId: MUTATION,
    } as const;
    expect(built(prepareExpense(repair)).payload).toMatchObject({ standDownId: MUTATION });
    // Changed to fuel, or to a general cost, after it was chosen: nothing is sent.
    expect(built(prepareExpense({ ...repair, category: "FUEL" })).payload).not.toHaveProperty(
      "standDownId",
    );
    expect(built(prepareExpense({ ...repair, motorcycleId: "" })).payload).not.toHaveProperty(
      "standDownId",
    );
  });

  it("refuses nothing, a fraction or no words, beside the field", () => {
    expect(refusal(prepareExpense({ ...expense, amountText: "0" }))).toEqual({
      amount: "validation.amountPositive",
    });
    expect(Object.keys(refusal(prepareExpense({ ...expense, amountText: "12,5" })))).toEqual([
      "amount",
    ]);
    expect(refusal(prepareExpense({ ...expense, description: "   " }))).toEqual({
      description: "common.requiredField",
    });
  });

  it("sends a cost on credit without an account, and refuses one with no supplier", () => {
    expect(
      built(
        prepareExpense({
          ...expense,
          onCredit: true,
          supplier: " Garage ",
          dueOn: "2026-10-01",
        }),
      ).payload,
    ).toMatchObject({
      onCredit: true,
      supplier: "Garage",
      dueOn: "2026-10-01",
    });
    expect(
      built(
        prepareExpense({
          ...expense,
          onCredit: true,
          supplier: "Garage",
        }),
      ).payload,
    ).not.toHaveProperty("account");
    expect(refusal(prepareExpense({ ...expense, onCredit: true, supplier: "  " }))).toEqual({
      supplier: "expense.onCreditNeedsSupplier",
    });
  });
});

describe("prepareDebt", () => {
  const debt = {
    type: DebtType.SUPPLIER,
    counterparty: " Garage Torricelli ",
    amountText: "50000",
    contractedOn: "2026-09-01",
    dueOn: "",
    description: " ",
    driverId: "",
    account: Account.CASH,
  };

  it("opens a supplier's balance under the supplier's name, moving no account", () => {
    expect(built(prepareDebt(debt))).toEqual({
      kind: "debt",
      payload: {
        clientMutationId: MUTATION,
        type: DebtType.SUPPLIER,
        counterparty: "Garage Torricelli",
        driverId: null,
        initialAmount: 50_000,
        contractedOn: "2026-09-01",
        dueOn: null,
        description: null,
      },
    });
  });

  it("opens a cash loan under the lender's name and the account the money arrived in", () => {
    expect(
      built(
        prepareDebt({
          ...debt,
          type: DebtType.CASH_LOAN,
          counterparty: " Bohr ",
        }),
      ),
    ).toEqual({
      kind: "debt",
      payload: {
        clientMutationId: MUTATION,
        type: DebtType.CASH_LOAN,
        counterparty: "Bohr",
        driverId: null,
        initialAmount: 50_000,
        contractedOn: "2026-09-01",
        dueOn: null,
        description: null,
        account: Account.CASH,
      },
    });
  });

  it("opens an advance under its driver and the account the cash left, never a typed name", () => {
    const draft = built(
      prepareDebt({
        ...debt,
        type: DebtType.DRIVER_LOAN,
        driverId: DRIVER,
        account: Account.MAINTENANCE_FUND,
        dueOn: "2026-10-01",
      }),
    );
    expect(draft.payload).toMatchObject({
      type: DebtType.DRIVER_LOAN,
      counterparty: null,
      driverId: DRIVER,
      account: Account.MAINTENANCE_FUND,
      dueOn: "2026-10-01",
    });
  });

  it("asks a supplier's balance for the supplier, and an advance for its driver", () => {
    expect(refusal(prepareDebt({ ...debt, counterparty: "  " }))).toEqual({
      counterparty: "common.requiredField",
    });
    expect(refusal(prepareDebt({ ...debt, type: DebtType.DRIVER_LOAN }))).toEqual({
      driverId: "common.requiredField",
    });
    expect(refusal(prepareDebt({ ...debt, amountText: "0" }))).toEqual({
      initialAmount: "validation.amountPositive",
    });
  });
});

describe("prepareRepayment", () => {
  it("pays a debt down from the account chosen, with the note trimmed", () => {
    const draft = built(
      prepareRepayment({
        debtId: DEBT,
        day: "2026-09-21",
        amountText: "10000",
        account: Account.CASH,
        note: " second instalment ",
      }),
    );
    expect(draft).toEqual({
      kind: "repayment",
      payload: {
        clientMutationId: MUTATION,
        debtId: DEBT,
        date: "2026-09-21",
        amount: 10_000,
        account: Account.CASH,
        note: "second instalment",
      },
    });
  });

  it("refuses an amount that is not above zero", () => {
    expect(
      refusal(
        prepareRepayment({
          debtId: DEBT,
          day: "2026-09-21",
          amountText: "",
          account: Account.CASH,
          note: "",
        }),
      ),
    ).toHaveProperty("amount");
  });
});

describe("prepareTransfer", () => {
  const transfer = {
    day: "2026-09-21",
    amountText: "6000",
    from: Account.CASH,
    to: Account.MAINTENANCE_FUND,
    label: " top-up ",
  };

  it("moves the amount from one account to the other, saying why", () => {
    expect(built(prepareTransfer(transfer))).toEqual({
      kind: "transfer",
      payload: {
        clientMutationId: MUTATION,
        date: "2026-09-21",
        amount: 6_000,
        from: Account.CASH,
        to: Account.MAINTENANCE_FUND,
        label: "top-up",
      },
    });
  });

  it("refuses a movement with no reason, or one that goes nowhere", () => {
    expect(refusal(prepareTransfer({ ...transfer, label: "" }))).toEqual({
      label: "common.requiredField",
    });
    expect(refusal(prepareTransfer({ ...transfer, to: Account.CASH }))).toEqual({
      to: "validation.sameAccountTransfer",
    });
  });
});

describe("prepareCashCount", () => {
  const count = {
    day: "2026-09-21",
    account: Account.CASH,
    countedText: "10000",
    note: " short one ",
    bookBalance: 12_000,
  };

  it("sends the drawer and the reason when they disagree with the books shown", () => {
    expect(built(prepareCashCount(count))).toEqual({
      kind: "cash_count",
      payload: {
        clientMutationId: MUTATION,
        date: "2026-09-21",
        account: Account.CASH,
        counted: 10_000,
        note: "short one",
      },
    });
  });

  it("allows an empty drawer that matches the books, with no reason", () => {
    expect(
      built(
        prepareCashCount({
          ...count,
          countedText: "0",
          note: "",
          bookBalance: 0,
        }),
      ),
    ).toMatchObject({
      kind: "cash_count",
      payload: { counted: 0, note: null },
    });
  });

  it("asks for a reason before the entry waits, when the drawer differs", () => {
    expect(refusal(prepareCashCount({ ...count, note: "  " }))).toEqual({
      note: "validation.cashCountReason",
    });
  });
});

describe("prepareTakings", () => {
  it("sends the slip's entry for the motorcycle and the day on screen", () => {
    const draft = built(
      prepareTakings(MOTORCYCLE, toBusinessDay("2026-09-21"), {
        amount: 0,
        type: "NONE",
        reason: "BREAKDOWN",
        note: null,
      }),
    );
    expect(draft).toEqual({
      kind: "revenue",
      payload: {
        clientMutationId: MUTATION,
        motorcycleId: MOTORCYCLE,
        date: "2026-09-21",
        amount: 0,
        type: "NONE",
        reason: "BREAKDOWN",
        note: null,
      },
    });
  });

  it("sends takings that paid a cost before the handover as the kind that carries both", () => {
    const draft = built(
      prepareTakings(MOTORCYCLE, toBusinessDay("2026-09-21"), {
        amount: 6_000,
        type: "FULL_DAY",
        reason: null,
        note: null,
        takingsCost: { category: "FUEL", amount: 2_000, description: "Full tank" },
      }),
    );
    expect(draft).toEqual({
      kind: "revenue_with_takings_cost",
      payload: {
        clientMutationId: MUTATION,
        motorcycleId: MOTORCYCLE,
        date: "2026-09-21",
        amount: 6_000,
        type: "FULL_DAY",
        reason: null,
        note: null,
        takingsCost: { category: "FUEL", amount: 2_000, description: "Full tank" },
      },
    });
  });

  it("sends takings that collect an advance as the kind that carries both", () => {
    const draft = built(
      prepareTakings(MOTORCYCLE, toBusinessDay("2026-09-21"), {
        amount: 6_000,
        type: "FULL_DAY",
        reason: null,
        note: null,
        retention: { debtId: DEBT, amount: 2_000, account: "MAINTENANCE_FUND" },
      }),
    );
    expect(draft).toEqual({
      kind: "revenue_with_retention",
      payload: {
        clientMutationId: MUTATION,
        motorcycleId: MOTORCYCLE,
        date: "2026-09-21",
        amount: 6_000,
        type: "FULL_DAY",
        reason: null,
        note: null,
        // The account the slip chose, not the default: a payload that left it
        // out would be recorded into the cash box and answered as applied.
        retention: { debtId: DEBT, amount: 2_000, account: "MAINTENANCE_FUND" },
      },
    });
  });
});

describe("prepare and the domain schema", () => {
  const expense = {
    day: "2026-09-21",
    amountText: "2 500",
    category: "FUEL",
    account: Account.CASH,
    motorcycleId: "",
    description: "Fuel",
    supplier: "",
  } as const;

  it("accepts the payload prepare builds, and both refuse a zero amount", () => {
    const draft = built(prepareExpense(expense));
    expect(queuedOperationSchema.safeParse(draft).success).toBe(true);

    expect(refusal(prepareExpense({ ...expense, amountText: "0" })).amount).toBeDefined();
    if (draft.kind !== "expense") throw new Error(draft.kind);
    expect(
      queuedOperationSchema.safeParse({
        ...draft,
        payload: { ...draft.payload, amount: 0 },
      }).success,
    ).toBe(false);
  });
});
