import { beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATION, toBusinessDay } from "@mtm/domain";
import type { SyncOperationStatus } from "@mtm/domain/sync";
import { applySyncBatch } from "../../src/sync/batch";
import { recordAdjustment } from "../../src/ledger/movements";
import {
  asOwner,
  createManager,
  createMotorcycle,
  createRider,
  db,
  literal,
  mutationId,
  resetDatabase,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * What `/api/sync` records, against the real database and the real writers.
 *
 * Every answer here decides what a phone forgets: `applied` and `duplicate`
 * let it go, `rejected` keeps it and shows why, `failed` and `skipped` keep it
 * to send again. So each is read off rows the database actually holds — or does
 * not hold — rather than off a stand-in for the writers.
 */

const DAY = "2026-09-07";
const DAY_BOOK = toBusinessDay(DAY);
const TARGET = OPERATION.defaultDailyTarget;

let manager: Actor;
let managerId: string;
let motorcycleId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
  motorcycleId = (await createMotorcycle()).id;
});

/** Operations as the device sends them: plain JSON, days as strings, ids minted on the phone. */
const queued = {
  revenue: (amount = TARGET) => ({
    kind: "revenue",
    payload: {
      clientMutationId: mutationId(),
      motorcycleId,
      date: DAY,
      amount,
      type: amount >= TARGET ? "FULL_DAY" : "PARTIAL",
      reason: amount >= TARGET ? null : "RAIN",
      note: null,
    },
  }),
  expense: (amount = 2_500, description = "Fuel") => ({
    kind: "expense",
    payload: {
      clientMutationId: mutationId(),
      date: DAY,
      category: "FUEL",
      amount,
      account: "CASH",
      description,
    },
  }),
  transfer: () => ({
    kind: "transfer",
    payload: {
      clientMutationId: mutationId(),
      date: DAY,
      amount: 1_000,
      from: "CASH",
      to: "MAINTENANCE_FUND",
      label: "Top-up",
    },
  }),
  cashCount: (counted = 0, note: string | null = null) => ({
    kind: "cash_count",
    payload: {
      clientMutationId: mutationId(),
      date: DAY,
      account: "CASH",
      counted,
      note,
    },
  }),
  debt: () => ({
    kind: "debt",
    payload: {
      clientMutationId: mutationId(),
      type: "SUPPLIER",
      counterparty: "Parts supplier",
      initialAmount: 40_000,
      contractedOn: "2026-09-01",
    },
  }),
  repayment: (debtId: string, amount = 5_000) => ({
    kind: "repayment",
    payload: {
      clientMutationId: mutationId(),
      debtId,
      date: DAY,
      amount,
      account: "CASH",
      note: null,
    },
  }),
};

type Queued = { readonly kind: string; readonly payload: { readonly clientMutationId: string } };

const idOf = (operation: Queued) => operation.payload.clientMutationId;

function statuses(results: readonly { status: SyncOperationStatus }[]): SyncOperationStatus[] {
  return results.map((result) => result.status);
}

/** A correction of `document`, as the device queues one: the live id, a reason, the new figures. */
function correction<T extends Queued>(
  kind: string,
  document: T,
  id: string,
  changes: Record<string, unknown>,
) {
  return {
    kind,
    payload: {
      ...document.payload,
      ...changes,
      id,
      changeReason: "typed wrong",
      clientMutationId: mutationId(),
    },
  };
}

/**
 * Every kind the queue carries, recorded through the batch: four new documents
 * and a repayment, then the four corrections of them. What a day of recording
 * offline sends on reconnection.
 */
async function everyKind(actor: Actor) {
  const revenue = queued.revenue();
  const expense = queued.expense();
  const transfer = queued.transfer();
  // Two debts: one corrected, one repaid — a debt already being repaid is not
  // corrected, it is voided and recorded again.
  const debt = queued.debt();
  const owed = queued.debt();
  const first = await applySyncBatch([revenue, expense, transfer, debt, owed], actor);

  const debtId = (await db.debt.findUniqueOrThrow({ where: { clientMutationId: idOf(debt) } })).id;
  const owedId = (await db.debt.findUniqueOrThrow({ where: { clientMutationId: idOf(owed) } })).id;
  const repayment = queued.repayment(owedId);
  const second = await applySyncBatch([repayment], actor);

  const liveId = {
    revenue: (await db.revenue.findUniqueOrThrow({ where: { clientMutationId: idOf(revenue) } }))
      .id,
    expense: (await db.expense.findUniqueOrThrow({ where: { clientMutationId: idOf(expense) } }))
      .id,
    repayment: (
      await db.repayment.findUniqueOrThrow({ where: { clientMutationId: idOf(repayment) } })
    ).id,
  };
  const corrections = [
    correction("correct_revenue", revenue, liveId.revenue, {
      amount: TARGET - 1_000,
      type: "PARTIAL",
      reason: "RAIN",
    }),
    correction("correct_expense", expense, liveId.expense, { amount: 3_000 }),
    correction("correct_debt", debt, debtId, { initialAmount: 35_000 }),
    correction("correct_repayment", repayment, liveId.repayment, { amount: 4_000 }),
  ];
  const third = await applySyncBatch(corrections, actor);

  return {
    batches: [[revenue, expense, transfer, debt, owed], [repayment], corrections] as const,
    results: [first, second, third] as const,
    corrections,
  };
}

/**
 * Makes the database refuse every new expense with `sqlstate` — a guarantee
 * no writer foresaw, or a database in trouble — for the length of `run`. The
 * refusal is the database's own, so it reaches the batch in the shape the
 * driver really gives it.
 */
async function whileExpensesFail(
  sqlstate: string,
  run: () => Promise<void>,
  when = "true",
): Promise<void> {
  await asOwner(`
    CREATE FUNCTION sync_test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'refused for the test' USING ERRCODE = TG_ARGV[0];
    END $$;
    CREATE TRIGGER sync_test_refuse BEFORE INSERT ON expenses
      FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION sync_test_refuse(${literal(sqlstate)});
  `);
  try {
    await run();
  } finally {
    await asOwner(`
      DROP TRIGGER IF EXISTS sync_test_refuse ON expenses;
      DROP FUNCTION IF EXISTS sync_test_refuse();
    `);
  }
}

describe("a cash count", () => {
  it("records a matching drawer through the queue", async () => {
    const operation = queued.cashCount(0);
    const results = await applySyncBatch([operation], manager);

    expect(statuses(results)).toEqual(["applied"]);
    expect(
      await db.cashCount.findUnique({ where: { clientMutationId: idOf(operation) } }),
    ).toMatchObject({ countedAmount: 0, bookBalance: 0, variance: 0 });
  });

  it("refuses a gap with no reason, naming the note field", async () => {
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY_BOOK,
        account: "CASH",
        direction: "IN",
        amount: 5_000,
        reason: "opening float",
      },
      manager,
    );
    const operation = queued.cashCount(0, null);
    const results = await applySyncBatch([operation], manager);

    expect(results[0]).toMatchObject({
      status: "rejected",
      messageKey: "validation.cashCountReason",
      params: { field: "note" },
    });
  });
});

describe("each kind of operation", () => {
  it("goes to the writer it belongs to, and is answered applied", async () => {
    const { results, corrections } = await everyKind(manager);

    expect(results.map(statuses)).toEqual([
      ["applied", "applied", "applied", "applied", "applied"],
      ["applied"],
      ["applied", "applied", "applied", "applied"],
    ]);
    // A correction reached its writer with the live id, the new figures and
    // the reason, and the corrected document is what the books now hold.
    const [revenue, expense, debt, repayment] = corrections.map(idOf);
    expect(await db.revenue.findUnique({ where: { clientMutationId: revenue! } })).toMatchObject({
      amount: TARGET - 1_000,
      type: "PARTIAL",
    });
    expect(await db.expense.findUnique({ where: { clientMutationId: expense! } })).toMatchObject({
      amount: 3_000,
    });
    expect(await db.debt.findUnique({ where: { clientMutationId: debt! } })).toMatchObject({
      initialAmount: 35_000,
    });
    expect(
      await db.repayment.findUnique({ where: { clientMutationId: repayment! } }),
    ).toMatchObject({ amount: 4_000 });
  });
});

describe("a replay", () => {
  it("is answered duplicate for every kind, even sent by a second manager, who becomes the author of nothing", async () => {
    const { batches } = await everyKind(manager);
    const second = await createManager("second.manager@test.local");
    const counts = async () => ({
      revenues: await db.revenue.count(),
      expenses: await db.expense.count(),
      debts: await db.debt.count(),
      repayments: await db.repayment.count(),
      lines: await db.ledgerEntry.count(),
    });
    const before = await counts();

    // The phone handed over, or a portal that swallowed the first answer: the
    // same operations again, from the other manager's session.
    for (const batch of batches) {
      expect(statuses(await applySyncBatch(batch, second))).toEqual(batch.map(() => "duplicate"));
    }

    expect(await counts()).toEqual(before);
    for (const table of ["revenue", "expense", "debt", "repayment"] as const) {
      const authors = await (
        db[table] as unknown as { findMany: (args: object) => Promise<{ createdById: string }[]> }
      ).findMany({ select: { createdById: true } });
      expect(authors.every((row) => row.createdById === managerId)).toBe(true);
    }
  });

  it("inside the batch that recorded it is answered duplicate, and recorded once", async () => {
    const expense = queued.expense();

    const results = await applySyncBatch([expense, expense], manager);

    expect(results).toEqual([
      { clientMutationId: idOf(expense), status: "applied" },
      { clientMutationId: idOf(expense), status: "duplicate" },
    ]);
    expect(await db.expense.count()).toBe(1);
  });
});

describe("a refusal", () => {
  it("of the data as sent is answered by the operation's own id, and the rest of the batch lands", async () => {
    const before = queued.expense();
    const invalid = queued.expense(0);
    const unreadable = { kind: "expense", payload: { amount: 10 } };
    const after = queued.expense();

    const results = await applySyncBatch([before, invalid, unreadable, after], manager);

    // The one with no readable id gets no answer: the device keeps what it
    // sent and did not hear about.
    expect(results).toEqual([
      { clientMutationId: idOf(before), status: "applied" },
      {
        clientMutationId: idOf(invalid),
        status: "rejected",
        messageKey: "validation.amountPositive",
      },
      { clientMutationId: idOf(after), status: "applied" },
    ]);
    expect(await db.expense.count()).toBe(2);
  });

  it("by a writer carries its key and the parameters its message needs", async () => {
    await applySyncBatch([queued.revenue()], manager);
    // The same motorcycle and day again, typed on another phone.
    const again = queued.revenue(TARGET - 500);

    const [result] = await applySyncBatch([again], manager);

    expect(result).toEqual({
      clientMutationId: idOf(again),
      status: "rejected",
      messageKey: "validation.revenueAlreadyRecorded",
      params: { number: 1, recordedAmount: TARGET },
    });
    expect(await db.revenue.count()).toBe(1);
  });

  it("the database will repeat on every retry is answered rejected, without naming the rule", async () => {
    const expense = queued.expense();

    await whileExpensesFail("23514", async () => {
      expect(await applySyncBatch([expense], manager)).toEqual([
        { clientMutationId: idOf(expense), status: "rejected", messageKey: "errors.CONFLICT" },
      ]);
    });
    expect(await db.expense.count()).toBe(0);
  });
});

/**
 * Puts one of the schema's own refusals on every new expense for the length of
 * `run`: `refuse_row_change`, the function behind every "this row never
 * changes" trigger, raising as all of them do — `RAISE EXCEPTION` with no code
 * of its own, which is `P0001`. `atCommit` defers it to COMMIT, as the
 * posting checks are, where the driver hands the error over in another shape.
 */
async function whileTheSchemaRefusesExpenses(
  atCommit: boolean,
  run: () => Promise<void>,
): Promise<void> {
  const trigger = atCommit
    ? `CREATE CONSTRAINT TRIGGER sync_test_schema_refusal AFTER INSERT ON expenses
         DEFERRABLE INITIALLY DEFERRED FOR EACH ROW`
    : `CREATE TRIGGER sync_test_schema_refusal BEFORE INSERT ON expenses FOR EACH ROW`;
  await asOwner(
    `${trigger} EXECUTE FUNCTION refuse_row_change(${literal("An expense is refused here")});`,
  );
  try {
    await run();
  } finally {
    await asOwner(`DROP TRIGGER IF EXISTS sync_test_schema_refusal ON expenses;`);
  }
}

describe("a trigger's refusal", () => {
  for (const atCommit of [false, true]) {
    it(`${atCommit ? "at commit" : "on the statement"} is rejected for good, never retried`, async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const refused = queued.expense();
      const next = queued.revenue();

      await whileTheSchemaRefusesExpenses(atCommit, async () => {
        expect(await applySyncBatch([refused, next], manager)).toEqual([
          { clientMutationId: idOf(refused), status: "rejected", messageKey: "errors.CONFLICT" },
          { clientMutationId: idOf(next), status: "applied" },
        ]);
      });
      expect(await db.expense.count()).toBe(0);
      // Answered, not unexpected: nothing logged as a failure.
      expect(logged).not.toHaveBeenCalled();
    });
  }
});

describe("an unexpected failure", () => {
  it("is answered failed, logged by name alone, and does not stop the batch", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const blip = queued.expense(2_700, "caught a blip");
    const next = queued.expense();

    await whileExpensesFail(
      "40P01",
      async () => {
        expect(await applySyncBatch([blip, next], manager)).toEqual([
          { clientMutationId: idOf(blip), status: "failed" },
          { clientMutationId: idOf(next), status: "applied" },
        ]);
      },
      "NEW.description = 'caught a blip'",
    );

    const lines = logged.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(lines).toEqual([
      expect.objectContaining({ event: "sync.apply.failed", clientMutationId: idOf(blip) }),
    ]);
    // Nothing from the payload or the database's message: they may carry
    // amounts or names.
    expect(JSON.stringify(lines)).not.toMatch(/2700|caught a blip|refused for the test/);
  });

  it("three times in a row stops the batch; the rest is answered skipped and lands once retried", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const batch = Array.from({ length: 5 }, () => queued.expense());

    await whileExpensesFail("40P01", async () => {
      expect(statuses(await applySyncBatch(batch, manager))).toEqual([
        "failed",
        "failed",
        "failed",
        "skipped",
        "skipped",
      ]);
    });
    expect(await db.expense.count()).toBe(0);

    // The database is back: the device sends everything it kept.
    expect(statuses(await applySyncBatch(batch, manager))).toEqual(batch.map(() => "applied"));
    expect(await db.expense.count()).toBe(5);
  });
});

describe("takings with a retention", () => {
  /** An advance the motorcycle's rider owes, opened through the queue like any other. */
  async function riderAdvance(initialAmount: number) {
    const rider = await createRider(motorcycleId, "Curie");
    const advance = {
      kind: "debt",
      payload: {
        clientMutationId: mutationId(),
        type: "DRIVER_LOAN",
        driverId: rider.id,
        initialAmount,
        contractedOn: "2026-09-01",
        account: "CASH",
      },
    };
    expect(statuses(await applySyncBatch([advance], manager))).toEqual(["applied"]);
    return (await db.debt.findUniqueOrThrow({ where: { clientMutationId: idOf(advance) } })).id;
  }

  const retained = (debtId: string, amount: number) => ({
    kind: "revenue_with_retention",
    payload: {
      ...queued.revenue().payload,
      retention: { debtId, amount, account: "CASH" },
    },
  });

  it("is applied as two records, then answered duplicate", async () => {
    const debtId = await riderAdvance(5_000);
    const operation = retained(debtId, 2_000);

    expect(statuses(await applySyncBatch([operation], manager))).toEqual(["applied"]);
    expect(statuses(await applySyncBatch([operation], manager))).toEqual(["duplicate"]);
    expect(await db.revenue.count()).toBe(1);
    expect(await db.repayment.count({ where: { debtId } })).toBe(1);
  });

  it("is rejected whole, with the retention's key and what is still owed", async () => {
    const debtId = await riderAdvance(1_500);
    const operation = retained(debtId, 2_000);

    expect(await applySyncBatch([operation], manager)).toEqual([
      {
        clientMutationId: idOf(operation),
        status: "rejected",
        messageKey: "retention.exceedsOutstanding",
        params: { outstanding: 1_500 },
      },
    ]);
    expect(await db.revenue.count()).toBe(0);
    expect(await db.repayment.count()).toBe(0);
  });
});
