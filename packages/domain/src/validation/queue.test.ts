import { describe, expect, it } from "vitest";
import { parseQueuedOperation, queuedOperationSchema, syncBatchSchema } from "./queue";
import { SYNC_BATCH_LIMIT } from "../sync";
import { DEBT, MOTORCYCLE, MUTATION, PARTNER } from "../test/ids";

describe("queuedOperationSchema", () => {
  it("accepts a correction of a day's takings", () => {
    const parsed = queuedOperationSchema.safeParse({
      kind: "correct_revenue",
      payload: {
        id: DEBT,
        changeReason: "wrong amount",
        clientMutationId: MUTATION,
        motorcycleId: MOTORCYCLE,
        date: "2026-09-07",
        amount: 6000,
        type: "FULL_DAY",
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts an advance and a repayment in one batch", () => {
    const operations = [
      {
        kind: "debt",
        payload: {
          type: "DRIVER_LOAN",
          counterparty: "Curie",
          driverId: MOTORCYCLE,
          initialAmount: 50_000,
          contractedOn: "2026-09-07",
          dueOn: null,
          description: null,
          account: "CASH",
          clientMutationId: MUTATION,
        },
      },
      {
        kind: "repayment",
        payload: {
          clientMutationId: PARTNER,
          debtId: DEBT,
          date: "2026-09-07",
          amount: 10_000,
          account: "CASH",
          note: null,
        },
      },
    ];
    expect(syncBatchSchema.safeParse({ operations }).success).toBe(true);
    expect(operations.map((operation) => parseQueuedOperation(operation).valid)).toEqual([
      true,
      true,
    ]);
  });

  // Recorded twice, a supplier balance moves no cash but doubles a liability:
  // it rides the queue under its mutation id like everything else.
  const supplierBalance = {
    type: "SUPPLIER",
    counterparty: "Garage",
    initialAmount: 10_000,
    contractedOn: "2026-09-07",
  };

  it("accepts a supplier balance under its mutation id", () => {
    const parsed = queuedOperationSchema.safeParse({
      kind: "debt",
      payload: { ...supplierBalance, clientMutationId: MUTATION },
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses any entry that carries no mutation id, and says which field", () => {
    const unnamed = [
      { kind: "debt", payload: supplierBalance },
      {
        kind: "revenue",
        payload: { motorcycleId: MOTORCYCLE, date: "2026-09-07", amount: 6000, type: "FULL_DAY" },
      },
    ];
    for (const operation of unnamed) {
      expect(parseQueuedOperation(operation)).toEqual({
        valid: false,
        clientMutationId: null,
        messageKey: "validation.syncIdInvalid",
        fieldErrors: { clientMutationId: "validation.syncIdInvalid" },
      });
    }
  });
});

describe("syncBatchSchema", () => {
  it("bounds the batch but leaves each operation to be judged on its own", () => {
    expect(syncBatchSchema.safeParse({ operations: [] }).success).toBe(false);
    expect(
      syncBatchSchema.safeParse({ operations: Array.from({ length: SYNC_BATCH_LIMIT + 1 }) })
        .success,
    ).toBe(false);
    // One unreadable entry must not fail the request for the good ones beside it.
    expect(syncBatchSchema.safeParse({ operations: [{ kind: "revenue" }, 42] }).success).toBe(true);
  });
});

describe("parseQueuedOperation", () => {
  it("names a refused entry back by its id, with the catalogue key that explains it", () => {
    const parsed = parseQueuedOperation({
      kind: "expense",
      payload: {
        clientMutationId: MUTATION,
        date: "2026-09-07",
        category: "FUEL",
        amount: 0,
        description: "Fuel",
      },
    });
    expect(parsed).toEqual({
      valid: false,
      clientMutationId: MUTATION,
      messageKey: "validation.amountPositive",
      fieldErrors: { amount: "validation.amountPositive" },
    });
  });

  it("names each refused field the way the form names it, so the refusal lands beside it", () => {
    const parsed = parseQueuedOperation({
      kind: "revenue",
      payload: {
        clientMutationId: MUTATION,
        motorcycleId: MOTORCYCLE,
        date: "nope",
        amount: -1,
        type: "FULL_DAY",
      },
    });
    expect(parsed).toMatchObject({ valid: false, clientMutationId: MUTATION });
    if (!parsed.valid) {
      // `payload.date` is the form's `date`: the prefix is the wire's, not the form's.
      expect(parsed.fieldErrors.date).toBe("validation.dateFormat");
      expect(parsed.fieldErrors.amount).toMatch(/^validation\./);
      expect(Object.keys(parsed.fieldErrors).some((field) => field.startsWith("payload"))).toBe(
        false,
      );
    }
  });

  it("falls back to a generic key rather than show Zod's own sentence", () => {
    const parsed = parseQueuedOperation({
      kind: "transfer",
      payload: { clientMutationId: MUTATION, date: "2026-09-07", amount: 5, from: "CASH" },
    });
    expect(parsed).toMatchObject({ valid: false, clientMutationId: MUTATION });
    if (!parsed.valid) expect(parsed.messageKey).toMatch(/^[a-z]+\.\w+$/i);

    // A refusal about the whole — an unknown kind — is not about a field a form
    // renders, and is filed with the other refusals about the whole.
    expect(parseQueuedOperation({ kind: "unknown", payload: {} })).toEqual({
      valid: false,
      clientMutationId: null,
      messageKey: "errors.INVALID_INPUT",
      fieldErrors: { _: "errors.INVALID_INPUT" },
    });
  });

  it("echoes only something shaped like an id", () => {
    expect(parseQueuedOperation(null)).toMatchObject({ clientMutationId: null });
    expect(
      parseQueuedOperation({ kind: "revenue", payload: { clientMutationId: "x".repeat(65) } }),
    ).toMatchObject({ clientMutationId: null });
    expect(
      parseQueuedOperation({ kind: "revenue", payload: { clientMutationId: 7 } }),
    ).toMatchObject({ clientMutationId: null });
  });
});
