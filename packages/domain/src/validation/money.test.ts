import { describe, expect, it } from "vitest";
import {
  correctExpenseInputSchema,
  correctRevenueInputSchema,
  correctRevenueWithArrearsInputSchema,
  correctRevenueWithTakingsCostInputSchema,
  splitCorrection,
} from "./corrections";
import {
  adjustmentInputSchema,
  contributionInputSchema,
  debtInputSchema,
  expenseInputSchema,
  repaymentInputSchema,
  revenueInputSchema,
  revenueWithArrearsInputSchema,
  revenueWithRetentionInputSchema,
  revenueWithTakingsCostInputSchema,
  transferInputSchema,
} from "./money";
import { fieldMessageKeys } from "./primitives";
import { MAX_PLAUSIBLE_AMOUNT, assertAmount } from "../money/amount";
import { revenueBreaches } from "../revenue";

type RevenueEntry = Parameters<typeof revenueBreaches>[0];
import { DEBT, MOTORCYCLE, MUTATION, PARTNER } from "../test/ids";

describe("revenueInputSchema", () => {
  it("accepts a full day's takings", () => {
    const parsed = revenueInputSchema.safeParse({
      clientMutationId: MUTATION,
      motorcycleId: MOTORCYCLE,
      date: "2026-09-07",
      amount: 6000,
      type: "FULL_DAY",
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses a NONE day without a reason", () => {
    const parsed = revenueInputSchema.safeParse({
      clientMutationId: MUTATION,
      motorcycleId: MOTORCYCLE,
      date: "2026-09-07",
      amount: 0,
      type: "NONE",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).reason).toBe("validation.noneNeedsReason");
    }
  });

  it("refuses 'other' as a reason until the note says what it was", () => {
    const base = {
      clientMutationId: MUTATION,
      motorcycleId: MOTORCYCLE,
      date: "2026-09-07",
      amount: 0,
      type: "NONE",
      reason: "OTHER",
    };
    const parsed = revenueInputSchema.safeParse({ ...base, note: " " });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).note).toBe("validation.otherNeedsNote");
    }
    expect(revenueInputSchema.safeParse({ ...base, note: "Flooded road" }).success).toBe(true);
  });

  it("refuses a zero amount that is not typed NONE", () => {
    const parsed = revenueInputSchema.safeParse({
      clientMutationId: MUTATION,
      motorcycleId: MOTORCYCLE,
      date: "2026-09-07",
      amount: 0,
      type: "FULL_DAY",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).amount).toBe("validation.zeroNeedsNoneType");
    }
  });

  it("refuses a fractional amount", () => {
    const parsed = revenueInputSchema.safeParse({
      clientMutationId: MUTATION,
      motorcycleId: MOTORCYCLE,
      date: "2026-09-07",
      amount: 6000.5,
      type: "FULL_DAY",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("expenseInputSchema", () => {
  const paid = {
    clientMutationId: MUTATION,
    date: "2026-09-07",
    category: "FUEL",
    amount: 4000,
    description: "Fuel",
  };

  it("accepts a paid cost with no account — the writer pays it from cash", () => {
    const parsed = expenseInputSchema.parse(paid);
    expect(parsed.account).toBeUndefined();
    expect(parsed.onCredit).toBeUndefined();
  });

  it("accepts a repair on credit that names the garage", () => {
    expect(
      expenseInputSchema.safeParse({
        ...paid,
        category: "REPAIR",
        onCredit: true,
        supplier: "Garage",
        dueOn: "2026-10-01",
      }).success,
    ).toBe(true);
  });

  it("refuses a cost on credit due before the day of the cost, and reads no due date on a paid one", () => {
    const early = { ...paid, category: "REPAIR", supplier: "Garage", dueOn: "2026-09-01" };
    const parsed = expenseInputSchema.safeParse({ ...early, onCredit: true });
    expect(parsed.success ? {} : fieldMessageKeys(parsed.error)).toEqual({
      dueOn: "debt.dueBeforeContracted",
    });
    expect(
      expenseInputSchema.safeParse({ ...early, onCredit: true, dueOn: paid.date }).success,
    ).toBe(true);
    expect(expenseInputSchema.safeParse(early).success).toBe(true);
  });

  it("refuses a cost on credit with no supplier", () => {
    const parsed = expenseInputSchema.safeParse({ ...paid, onCredit: true });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).supplier).toBe("expense.onCreditNeedsSupplier");
    }
  });

  it("refuses a motorcycle purchase on credit", () => {
    const parsed = expenseInputSchema.safeParse({
      ...paid,
      category: "ACQUISITION",
      onCredit: true,
      supplier: "Dealer",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).category).toBe("expense.acquisitionOnCredit");
    }
  });

  it("names an immobilisation only for a repair cost attached to its motorcycle", () => {
    const repair = {
      clientMutationId: MUTATION,
      date: "2026-09-07",
      category: "REPAIR",
      amount: 4000,
      description: "Clutch",
      motorcycleId: MOTORCYCLE,
      standDownId: DEBT,
    };
    expect(expenseInputSchema.safeParse(repair).success).toBe(true);
    for (const refused of [
      { ...repair, category: "FUEL" },
      { ...repair, motorcycleId: null },
    ]) {
      const parsed = expenseInputSchema.safeParse(refused);
      expect(parsed.success ? {} : fieldMessageKeys(parsed.error)).toEqual({
        standDownId: "expense.standDownNeedsRepair",
      });
    }
  });

  it("refuses a zero expense", () => {
    expect(
      expenseInputSchema.safeParse({
        clientMutationId: MUTATION,
        date: "2026-09-07",
        category: "FUEL",
        amount: 0,
        description: "Nothing",
      }).success,
    ).toBe(false);
  });

  it("refuses a driver advance recorded as an expense", () => {
    const parsed = expenseInputSchema.safeParse({
      clientMutationId: MUTATION,
      date: "2026-09-07",
      category: "DRIVER_ADVANCE",
      amount: 10_000,
      description: "Advance",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).category).toBe("expense.useDebtForAdvance");
    }
  });
});

describe("transferInputSchema", () => {
  it("refuses moving money onto the same account", () => {
    const parsed = transferInputSchema.safeParse({
      clientMutationId: MUTATION,
      date: "2026-09-07",
      amount: 1000,
      from: "CASH",
      to: "CASH",
      label: "noop",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).to).toBe("validation.sameAccountTransfer");
    }
  });
});

describe("contributionInputSchema", () => {
  const contribution = {
    clientMutationId: MUTATION,
    date: "2026-09-07",
    partnerId: PARTNER,
    amount: 100_000,
  };

  it("accepts a partner contribution", () => {
    expect(contributionInputSchema.safeParse(contribution).success).toBe(true);
  });

  // The column has always refused a transfer of nothing. Letting one through
  // here bought the person a conflict with a record they never mentioned,
  // instead of a sentence on the field they typed it in.
  it("refuses a foreign transfer of nothing, as the column does", () => {
    const parsed = contributionInputSchema.safeParse({ ...contribution, foreignAmount: 0 });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).foreignAmount).toBe("validation.amountPositive");
    }
  });

  it("refuses a foreign figure beyond the plausible ceiling", () => {
    const parsed = contributionInputSchema.safeParse({
      ...contribution,
      foreignAmount: MAX_PLAUSIBLE_AMOUNT + 1,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).foreignAmount).toBe("validation.amountTooLarge");
    }
  });

  it("still accepts a transfer that cost no fees, and one sent from nowhere", () => {
    expect(
      contributionInputSchema.safeParse({ ...contribution, foreignAmount: 150, foreignFees: 0 })
        .success,
    ).toBe(true);
    expect(
      contributionInputSchema.safeParse({ ...contribution, foreignAmount: null }).success,
    ).toBe(true);
  });

  it("refuses fees below zero", () => {
    const parsed = contributionInputSchema.safeParse({
      ...contribution,
      foreignAmount: 150,
      foreignFees: -1,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).foreignFees).toBe("validation.amountNonNegative");
    }
  });
});

describe("debt and repayment", () => {
  it("accepts a supplier debt", () => {
    expect(
      debtInputSchema.safeParse({
        clientMutationId: MUTATION,
        type: "SUPPLIER",
        counterparty: "Parts",
        initialAmount: 50_000,
        contractedOn: "2026-09-01",
      }).success,
    ).toBe(true);
  });

  it("refuses a debt due before the day it was contracted, of either kind", () => {
    const supplier = {
      clientMutationId: MUTATION,
      type: "SUPPLIER",
      counterparty: "Parts",
      initialAmount: 50_000,
      contractedOn: "2026-09-07",
    };
    const advance = { ...supplier, type: "DRIVER_LOAN", driverId: DEBT, account: "CASH" };
    for (const debt of [supplier, advance]) {
      const parsed = debtInputSchema.safeParse({ ...debt, dueOn: "2026-09-06" });
      expect(parsed.success ? {} : fieldMessageKeys(parsed.error)).toEqual({
        dueOn: "debt.dueBeforeContracted",
      });
      expect(debtInputSchema.safeParse({ ...debt, dueOn: "2026-09-07" }).success).toBe(true);
    }
  });

  it("refuses a supplier debt with no mutation id", () => {
    // It moves no cash on the day, but submitted twice it is two liabilities.
    expect(
      debtInputSchema.safeParse({
        type: "SUPPLIER",
        counterparty: "Parts",
        initialAmount: 50_000,
        contractedOn: "2026-09-01",
      }).success,
    ).toBe(false);
  });

  it("requires a supplier debt to name who it is owed to", () => {
    const parsed = debtInputSchema.safeParse({
      clientMutationId: MUTATION,
      type: "SUPPLIER",
      initialAmount: 50_000,
      contractedOn: "2026-09-01",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).counterparty).toBe("common.requiredField");
    }
  });

  it("takes a cash loan by who lent it and the account the money arrived in", () => {
    expect(
      debtInputSchema.safeParse({
        clientMutationId: MUTATION,
        type: "CASH_LOAN",
        counterparty: "Bohr",
        account: "CASH",
        initialAmount: 80_000,
        contractedOn: "2026-09-01",
      }).success,
    ).toBe(true);
  });

  it("requires a cash loan to name who is owed and which account received it", () => {
    const unnamed = debtInputSchema.safeParse({
      clientMutationId: MUTATION,
      type: "CASH_LOAN",
      account: "CASH",
      initialAmount: 80_000,
      contractedOn: "2026-09-01",
    });
    expect(unnamed.success).toBe(false);
    if (!unnamed.success) {
      expect(fieldMessageKeys(unnamed.error).counterparty).toBe("common.requiredField");
    }
    const unaccounted = debtInputSchema.safeParse({
      clientMutationId: MUTATION,
      type: "CASH_LOAN",
      counterparty: "Bohr",
      initialAmount: 80_000,
      contractedOn: "2026-09-01",
    });
    expect(unaccounted.success).toBe(false);
    if (!unaccounted.success) {
      expect(fieldMessageKeys(unaccounted.error).account).toBe("common.requiredField");
    }
  });

  it("takes a driver advance by its driver alone, without a typed name", () => {
    expect(
      debtInputSchema.safeParse({
        clientMutationId: MUTATION,
        type: "DRIVER_LOAN",
        driverId: PARTNER,
        account: "CASH",
        initialAmount: 20_000,
        contractedOn: "2026-09-01",
      }).success,
    ).toBe(true);
  });

  it("accepts a repayment against a debt", () => {
    expect(
      repaymentInputSchema.safeParse({
        clientMutationId: MUTATION,
        debtId: DEBT,
        date: "2026-09-07",
        amount: 10_000,
      }).success,
    ).toBe(true);
  });
});

describe("adjustmentInputSchema", () => {
  it("takes a direction rather than a signed amount", () => {
    const parsed = adjustmentInputSchema.parse({
      clientMutationId: MUTATION,
      date: "2026-09-07",
      account: "CASH",
      direction: "OUT",
      amount: 500,
      reason: "Note lost",
    });
    expect(parsed.direction).toBe("OUT");
  });
});

describe("correctRevenueInputSchema", () => {
  it("requires the live id and a change comment beside the create facts", () => {
    const base = {
      clientMutationId: MUTATION,
      motorcycleId: MOTORCYCLE,
      date: "2026-09-07",
      amount: 5500,
      type: "PARTIAL",
      reason: "RAIN",
      note: null,
    };
    expect(correctRevenueInputSchema.safeParse(base).success).toBe(false);
    expect(
      correctRevenueInputSchema.safeParse({
        ...base,
        id: DEBT,
        changeReason: " ",
      }).success,
    ).toBe(false);
    const parsed = correctRevenueInputSchema.safeParse({
      ...base,
      id: DEBT,
      changeReason: "recounted at the yard",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(splitCorrection(parsed.data)).toEqual({
        id: DEBT,
        changeReason: "recounted at the yard",
        input: base,
      });
    }
  });
});

describe("a short day's gap the driver still owes", () => {
  const shortDay = {
    clientMutationId: MUTATION,
    motorcycleId: MOTORCYCLE,
    date: "2026-09-07",
    amount: 4000,
    type: "PARTIAL",
    reason: "RAIN",
  };

  it("travels as a kind of its own, which is refused without the gap", () => {
    const parsed = revenueWithArrearsInputSchema.safeParse(shortDay);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).arrears).toBe("debt.arrearsIsTheGap");
    }
    expect(revenueWithArrearsInputSchema.safeParse({ ...shortDay, arrears: 2000 }).success).toBe(
      true,
    );
  });

  it("is refused on a correction of that kind as well", () => {
    const correction = { ...shortDay, id: DEBT, changeReason: "recounted at the yard" };
    const parsed = correctRevenueWithArrearsInputSchema.safeParse(correction);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).arrears).toBe("debt.arrearsIsTheGap");
    }
    expect(
      correctRevenueWithArrearsInputSchema.safeParse({ ...correction, arrears: 2000 }).success,
    ).toBe(true);
  });

  it("is not owed on takings that already collect an advance", () => {
    const parsed = revenueWithRetentionInputSchema.safeParse({
      ...shortDay,
      arrears: 2000,
      retention: { debtId: DEBT, amount: 500 },
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).arrears).toBe("debt.arrearsNotWithRetention");
    }
  });

  it("is never opened from the debts form: it belongs to the day's takings", () => {
    const parsed = debtInputSchema.safeParse({
      clientMutationId: MUTATION,
      type: "DRIVER_ARREARS",
      driverId: PARTNER,
      initialAmount: 2000,
      contractedOn: "2026-09-07",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).type).toBe("debt.arrearsWithTheDay");
    }
  });
});

describe("correctExpenseInputSchema", () => {
  it("refuses a blank change comment", () => {
    const parsed = correctExpenseInputSchema.safeParse({
      id: DEBT,
      changeReason: "",
      clientMutationId: MUTATION,
      date: "2026-09-07",
      category: "FUEL",
      amount: 2500,
      account: "CASH",
      description: "Fuel",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("the amount ceiling", () => {
  // The schema guards the form and `assertAmount` guards the write path. If
  // they ever disagreed, the device would queue a figure the server then threw
  // on, and a thrown figure is retried for ever rather than handed back.
  it("is the same figure the write path enforces", () => {
    const parsed = adjustmentInputSchema.safeParse({
      clientMutationId: MUTATION,
      date: "2026-09-07",
      account: "CASH",
      direction: "IN",
      amount: MAX_PLAUSIBLE_AMOUNT,
      reason: "Counted twice",
    });
    expect(parsed.success).toBe(true);
    expect(assertAmount(MAX_PLAUSIBLE_AMOUNT)).toBe(MAX_PLAUSIBLE_AMOUNT);

    const beyond = adjustmentInputSchema.safeParse({
      clientMutationId: MUTATION,
      date: "2026-09-07",
      account: "CASH",
      direction: "IN",
      amount: MAX_PLAUSIBLE_AMOUNT + 1,
      reason: "Counted twice",
    });
    expect(beyond.success).toBe(false);
    if (!beyond.success) {
      expect(fieldMessageKeys(beyond.error).amount).toBe("validation.amountTooLarge");
    }
    expect(() => assertAmount(MAX_PLAUSIBLE_AMOUNT + 1)).toThrow(
      expect.objectContaining({ messageKey: "validation.amountTooLarge" }),
    );
  });
});

describe("a rule the form and the writer share", () => {
  // Written once, as schema refinements and again in the writer, the revenue
  // rules had drifted. Now the schema files what `revenueBreaches` returns, so
  // whatever the form refuses the writer refuses with the same key, and the
  // other way round — except the shortfall, which needs a target the form
  // has not read.
  const ENTRIES: readonly RevenueEntry[] = [
    { amount: 0, type: "NONE" },
    { amount: 1000, type: "NONE", reason: "RAIN" },
    { amount: 1000, type: "NONE" },
    { amount: 0, type: "NONE", reason: "OTHER", note: " " },
    { amount: 0, type: "FULL_DAY" },
    { amount: 0, type: "PARTIAL", reason: "OTHER" },
    { amount: 4000, type: "PARTIAL", reason: "OTHER", note: "Checkpoint" },
    { amount: 4000, type: "PARTIAL" },
    { amount: 6000, type: "FULL_DAY" },
  ];

  it.each(ENTRIES)("refuses %o with the writer's keys, field by field", (entry) => {
    const parsed = revenueInputSchema.safeParse({
      clientMutationId: MUTATION,
      motorcycleId: MOTORCYCLE,
      date: "2026-09-07",
      ...entry,
    });
    const expected = Object.fromEntries(
      revenueBreaches(entry).map((breach) => [breach.field, breach.messageKey]),
    );
    expect(parsed.success ? {} : fieldMessageKeys(parsed.error)).toEqual(expected);
  });
});

describe("a cost paid from the day's takings", () => {
  const takings = {
    clientMutationId: MUTATION,
    motorcycleId: MOTORCYCLE,
    date: "2026-09-07",
    amount: 6000,
    type: "FULL_DAY",
  };
  const fuel = { category: "FUEL", amount: 2000, description: "Full tank" };

  it("accepts the cost with the takings, and refuses one larger than them", () => {
    expect(
      revenueWithTakingsCostInputSchema.safeParse({ ...takings, takingsCost: fuel }).success,
    ).toBe(true);
    const parsed = revenueWithTakingsCostInputSchema.safeParse({
      ...takings,
      takingsCost: { ...fuel, amount: 7000 },
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).takingsCost).toBe("takingsCost.exceedsTakings");
    }
  });

  it("names the cost on a correction, or says it is gone", () => {
    const correction = { ...takings, id: DEBT, changeReason: "recounted at the yard" };
    const missing = correctRevenueWithTakingsCostInputSchema.safeParse(correction);
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(fieldMessageKeys(missing.error).takingsCost).toBe("takingsCost.sayWhich");
    }
    expect(
      correctRevenueWithTakingsCostInputSchema.safeParse({ ...correction, dropTakingsCost: true })
        .success,
    ).toBe(true);
    expect(
      correctRevenueWithTakingsCostInputSchema.safeParse({ ...correction, takingsCost: fuel })
        .success,
    ).toBe(true);
    const over = correctRevenueWithTakingsCostInputSchema.safeParse({
      ...correction,
      takingsCost: { ...fuel, amount: 7000 },
    });
    expect(over.success).toBe(false);
    if (!over.success) {
      expect(fieldMessageKeys(over.error).takingsCost).toBe("takingsCost.exceedsTakings");
    }
  });
});
