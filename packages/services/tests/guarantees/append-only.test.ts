import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { voidExpense } from "../../src/documents/expenses";
import { voidRevenue } from "../../src/documents/revenues";
import { expectRefusedBy } from "../support/catalogue";
import {
  asOwner,
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  literal,
  resetDatabase,
  writtenContribution,
  writtenDebt,
  writtenExpense,
  writtenPayout,
  writtenRepayment,
  writtenRevenue,
  writtenSale,
} from "../support/helpers";

/** A full day at the fleet's default target. */
const TARGET = OPERATION.defaultDailyTarget;

/** A count that matches, posted with no line: the row still must not be deleted. */
async function counted(): Promise<string> {
  const id = crypto.randomUUID();
  await db.$executeRawUnsafe(
    `INSERT INTO cash_counts (id, date, account, "countedAmount", "bookBalance", variance, "clientMutationId")
     VALUES (${literal(id)}, DATE '2026-09-07', 'CASH', 0, 0, 0, ${literal(crypto.randomUUID())})`,
  );
  return id;
}

/**
 * What is written stays written.
 *
 * The ledger takes no UPDATE and no DELETE; a money document is voided, never
 * removed; a fact cannot move once it is recorded; the trail and the closings
 * are append-only; and no table that refuses a delete may be emptied by a
 * TRUNCATE either. Each rule is tried here against the database directly —
 * under the application's role, which holds no grant for most of it, and as
 * the owner, who could drop the trigger but meets it first.
 */
beforeEach(resetDatabase);

describe("the ledger is append-only", () => {
  async function seedEntry() {
    const motorcycle = await createMotorcycle();
    const revenue = await writtenRevenue({ motorcycleId: motorcycle.id });
    return db.ledgerEntry.findFirstOrThrow({ where: { revenueId: revenue.id, account: "CASH" } });
  }

  // Twice over: the application holds no grant to change a line, and the
  // owner, who could grant one, still meets the trigger.
  it("refuses an update", async () => {
    const entry = await seedEntry();
    await expect(
      db.ledgerEntry.update({ where: { id: entry.id }, data: { amount: 999_999 } }),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      asOwner(`UPDATE ledger_entries SET amount = 999999 WHERE id = ${literal(entry.id)}`),
    ).rejects.toThrow(/append-only/i);
  });

  it("refuses a delete", async () => {
    const entry = await seedEntry();
    await expect(db.ledgerEntry.delete({ where: { id: entry.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      asOwner(`DELETE FROM ledger_entries WHERE id = ${literal(entry.id)}`),
    ).rejects.toThrow(/append-only/i);
  });

  it("refuses a zero-amount entry, which would mean nothing", async () => {
    await expectRefusedBy(
      db.ledgerEntry.create({
        data: {
          account: "CASH",
          amount: 0,
          date: businessDayToDate(toBusinessDay("2026-09-07")),
          kind: "ADJUSTMENT",
        },
      }),
      "ledger_entries_amount_non_zero",
    );
  });
});

describe("money documents cannot be deleted or revived", () => {
  async function seedExpense() {
    const manager = await createManager(`expense-${crypto.randomUUID()}@test.local`);
    const expense = await writtenExpense({ createdById: manager.id });
    return { expense, manager };
  }

  it("refuses a hard delete", async () => {
    const { expense } = await seedExpense();
    await expect(db.expense.delete({ where: { id: expense.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(asOwner(`DELETE FROM expenses WHERE id = ${literal(expense.id)}`)).rejects.toThrow(
      /cannot be deleted/i,
    );
  });

  // Production hit this: change_history_lineage backfilled lineageId with a
  // plain UPDATE, and the voided-row freeze refused every voided contribution.
  // Migrations that plant a column on existing money rows must DISABLE TRIGGER
  // USER for that statement (see the lineage migration and this suite's peers).
  it("refuses a lineage backfill onto a voided document", async () => {
    const { expense, manager } = await seedExpense();
    await voidExpense(expense.id, "mistake", manager);
    await expect(
      asOwner(`UPDATE expenses SET "lineageId" = "id" WHERE id = ${literal(expense.id)}`),
    ).rejects.toThrow(/cannot be modified/i);
  });

  it("refuses deleting a revenue that still has ledger entries", async () => {
    const motorcycle = await createMotorcycle({
      number: 90 + Math.floor(Math.random() * 9),
    });
    const revenue = await writtenRevenue({ motorcycleId: motorcycle.id });
    await expect(db.revenue.delete({ where: { id: revenue.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(asOwner(`DELETE FROM revenues WHERE id = ${literal(revenue.id)}`)).rejects.toThrow(
      /cannot be deleted/i,
    );
  });
});

describe("money facts cannot move after insert", () => {
  it("refuses changing the amount on a live revenue", async () => {
    const motorcycle = await createMotorcycle();
    const revenue = await writtenRevenue({ motorcycleId: motorcycle.id });
    await expect(
      db.revenue.update({ where: { id: revenue.id }, data: { amount: 1 } }),
    ).rejects.toThrow(/money facts/i);
  });

  it("still allows voiding without touching money facts", async () => {
    const manager = await createManager(`void-facts-${crypto.randomUUID()}@test.local`);
    const motorcycle = await createMotorcycle();
    const revenue = await writtenRevenue({ motorcycleId: motorcycle.id, createdById: manager.id });
    await expect(voidRevenue(revenue.id, "correction", manager)).resolves.toBeUndefined();
    expect(await db.revenue.findUniqueOrThrow({ where: { id: revenue.id } })).toMatchObject({
      amount: TARGET,
      voidReason: "correction",
    });
  });

  it("refuses changing the amount on a debt", async () => {
    const debt = await db.debt.create({
      data: {
        clientMutationId: crypto.randomUUID(),
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 100_000,
        contractedOn: businessDayToDate(toBusinessDay("2026-09-07")),
      },
    });
    await expect(
      db.debt.update({ where: { id: debt.id }, data: { initialAmount: 1 } }),
    ).rejects.toThrow(/money facts/i);
  });

  it("still allows voiding a debt and changing its due date", async () => {
    const manager = await createManager(`void-debt-${crypto.randomUUID()}@test.local`);
    const debt = await db.debt.create({
      data: {
        clientMutationId: crypto.randomUUID(),
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 100_000,
        contractedOn: businessDayToDate(toBusinessDay("2026-09-07")),
      },
    });
    await expect(
      db.debt.update({
        where: { id: debt.id },
        data: {
          dueOn: businessDayToDate(toBusinessDay("2026-10-01")),
          voidedAt: new Date(),
          voidedById: manager.id,
          voidReason: "opened twice",
        },
      }),
    ).resolves.toBeTruthy();
  });
});

describe("papers, log notes and tasks cannot be deleted", () => {
  // Same defence money documents and connection events already have: the app
  // role has no DELETE grant, and a BEFORE DELETE trigger refuses the owner.
  // These three were grants alone until 20260927100000.

  it("refuses deleting a motorcycle paper", async () => {
    const motorcycle = await createMotorcycle();
    const paper = await db.motorcyclePaper.create({
      data: {
        motorcycleId: motorcycle.id,
        kind: "INSURANCE",
        expiresOn: businessDayToDate(toBusinessDay("2026-12-31")),
      },
    });
    await expect(db.motorcyclePaper.delete({ where: { id: paper.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      asOwner(`DELETE FROM motorcycle_papers WHERE id = ${literal(paper.id)}`),
    ).rejects.toThrow(/cannot be deleted/i);
  });

  it("refuses deleting a driver paper", async () => {
    const driver = await createDriver();
    const paper = await db.driverPaper.create({
      data: { driverId: driver.id, kind: "LICENCE" },
    });
    await expect(db.driverPaper.delete({ where: { id: paper.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      asOwner(`DELETE FROM driver_papers WHERE id = ${literal(paper.id)}`),
    ).rejects.toThrow(/cannot be deleted/i);
  });

  it("refuses deleting a log entry", async () => {
    const manager = await createManager(`log-${crypto.randomUUID()}@test.local`);
    const entry = await db.logEntry.create({
      data: {
        day: businessDayToDate(toBusinessDay("2026-09-07")),
        kind: "INCIDENT",
        text: "a note that stays",
        createdById: manager.id,
      },
    });
    await expect(db.logEntry.delete({ where: { id: entry.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      asOwner(`DELETE FROM log_entries WHERE id = ${literal(entry.id)}`),
    ).rejects.toThrow(/cannot be deleted/i);
  });

  it("refuses deleting a task", async () => {
    const task = await db.task.create({ data: { title: "stays on the list" } });
    await expect(db.task.delete({ where: { id: task.id } })).rejects.toThrow(/permission denied/i);
    await expect(asOwner(`DELETE FROM tasks WHERE id = ${literal(task.id)}`)).rejects.toThrow(
      /cannot be deleted/i,
    );
  });
});

describe("what lasts, dated, cannot be deleted", () => {
  // A period that never happened is voided; terms and weeks are corrected in
  // place. None is removed: no DELETE grant, and a trigger for the owner.
  it("refuses deleting a stand-down, a suspension, terms or a week", async () => {
    const motorcycle = await createMotorcycle();
    const driver = await db.driver.create({
      data: { name: "Stays", joinedOn: businessDayToDate(toBusinessDay("2026-01-01")) },
    });
    const standDown = await db.motorcycleStandDown.create({
      data: {
        motorcycleId: motorcycle.id,
        startsOn: businessDayToDate(toBusinessDay("2026-09-07")),
        reason: "REPAIR",
      },
    });
    const suspension = await db.driverSuspension.create({
      data: { driverId: driver.id, startsOn: businessDayToDate(toBusinessDay("2026-09-07")) },
    });
    const terms = await db.motorcycleTerms.findFirstOrThrow({
      where: { motorcycleId: motorcycle.id },
    });
    const week = await db.workingWeek.findFirstOrThrow();

    await expect(db.motorcycleStandDown.delete({ where: { id: standDown.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(db.driverSuspension.delete({ where: { id: suspension.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(db.motorcycleTerms.delete({ where: { id: terms.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(db.workingWeek.delete({ where: { id: week.id } })).rejects.toThrow(
      /permission denied/i,
    );
    for (const [table, id] of [
      ["motorcycle_stand_downs", standDown.id],
      ["driver_suspensions", suspension.id],
      ["motorcycle_terms", terms.id],
      ["working_weeks", week.id],
    ] as const) {
      await expect(asOwner(`DELETE FROM ${table} WHERE id = ${literal(id)}`)).rejects.toThrow(
        /cannot be deleted/i,
      );
    }
  });
});

describe("the audit trail is append-only", () => {
  it("refuses an update or a delete", async () => {
    const event = await db.auditEvent.create({
      data: {
        action: "CREATE",
        entityType: "Motorcycle",
        entityId: crypto.randomUUID(),
        after: { number: 1 },
      },
    });
    // The application holds no UPDATE on the column; the owner meets the trigger.
    await expect(
      db.auditEvent.update({ where: { id: event.id }, data: { action: "UPDATE" } }),
    ).rejects.toThrow(/permission denied/i);
    await expect(db.auditEvent.delete({ where: { id: event.id } })).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      asOwner(`UPDATE audit_events SET action = 'UPDATE' WHERE id = ${literal(event.id)}`),
    ).rejects.toThrow(/append-only/i);
    await expect(
      asOwner(`DELETE FROM audit_events WHERE id = ${literal(event.id)}`),
    ).rejects.toThrow(/append-only/i);
  });

  it("clears the address and the device, and refuses to rewrite them", async () => {
    const event = await db.auditEvent.create({
      data: {
        action: "VIEW",
        entityType: "Screen",
        entityId: "/today",
        ipAddress: "203.0.113.8",
        userAgent: "Phone",
      },
    });
    await db.auditEvent.update({
      where: { id: event.id },
      data: { ipAddress: null, userAgent: null },
    });
    const cleared = await db.auditEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(cleared.ipAddress).toBeNull();
    expect(cleared.userAgent).toBeNull();
    expect(cleared.action).toBe("VIEW");
    await expect(
      db.auditEvent.update({ where: { id: event.id }, data: { ipAddress: "203.0.113.9" } }),
    ).rejects.toThrow(/may only be cleared/i);
    await expect(
      db.auditEvent.update({ where: { id: event.id }, data: { actorRole: "MANAGER" } }),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      asOwner(`UPDATE audit_events SET "actorRole" = 'MANAGER' WHERE id = ${literal(event.id)}`),
    ).rejects.toThrow(/append-only/i);
  });
});

describe("never-deleted tables refuse TRUNCATE without the fixture GUC", () => {
  // TRUNCATE does not fire row triggers, so the DELETE and append-only guards
  // never see it. The list is the grants': every table the application may
  // not DELETE from is one nobody empties either, and the guard says so to
  // the owner too. Read from the catalogue on the application's own
  // connection, so a table added with no DELETE grant is expected here at
  // once.
  async function guardedTables(): Promise<string[]> {
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT c.relname AS table_name
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'
        AND NOT has_table_privilege(current_user, c.oid, 'DELETE')
      ORDER BY 1
    `;
    return rows.map((row) => row.table_name);
  }

  it("guards every table the application may not delete from, and nothing else", async () => {
    const withGuard = await db.$queryRaw<{ table_name: string }[]>`
      SELECT DISTINCT c.relname AS table_name
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal AND t.tgfoid = 'reject_append_only_truncate'::regproc
      ORDER BY 1
    `;
    expect(withGuard.map((row) => row.table_name)).toEqual(await guardedTables());
  });

  // Issued as the owner: the application role holds no TRUNCATE at all, so on
  // its connection this would only ever prove the missing grant.
  it("blocks a bare truncate of each, even for the owner", async () => {
    const tables = await guardedTables();
    expect(tables).toEqual(
      expect.arrayContaining(["motorcycle_sales", "payouts", "revenues", "users", "motorcycles"]),
    );
    for (const table of tables) {
      await expect(asOwner(`TRUNCATE TABLE "${table}" CASCADE`), table).rejects.toThrow(
        /append-only|cannot be truncated/i,
      );
    }
  });

  it("still lets a fixture reset run with the GUC set", async () => {
    await expect(resetDatabase()).resolves.toBeUndefined();
  });
});

describe("every money document refuses a delete", () => {
  // The guard is one function fed one sentence, so the table it fires on is
  // the only thing that differs: proving it on two tables and assuming the
  // other five is how the two that arrived later went unprotected for a week.
  it("refuses a delete of each, even for the owner", async () => {
    const partner = await createPartner();
    const motorcycle = await createMotorcycle({ number: 1 });
    const sold = await createMotorcycle({ number: 2 });
    const documents: readonly (readonly [string, string])[] = [
      ["revenues", (await writtenRevenue({ motorcycleId: motorcycle.id })).id],
      ["expenses", (await writtenExpense()).id],
      ["contributions", (await writtenContribution({ partnerId: partner.id })).id],
      ["debts", (await writtenDebt()).id],
      ["repayments", (await writtenRepayment()).id],
      ["motorcycle_sales", (await writtenSale({ motorcycleId: sold.id })).id],
      ["payouts", (await writtenPayout({ partnerId: partner.id })).id],
      ["cash_counts", await counted()],
    ];

    expect(documents).toHaveLength(8);
    for (const [table, id] of documents) {
      await expect(
        asOwner(`DELETE FROM "${table}" WHERE id = ${literal(id)}`),
        table,
      ).rejects.toThrow(/cannot be deleted/i);
    }
  });
});

describe("a money document's facts are frozen, its free text is not", () => {
  /**
   * One `freeze_facts_except` per table, and the columns a manager may still
   * fill in afterwards are that trigger's arguments. Every table is exercised
   * on both sides — one mutable column accepted, one fact refused — because a
   * wrong argument list is invisible until the fact it forgot moves.
   */
  const TABLES = [
    { table: "revenues", mutable: `note = 'counted at dusk'`, fact: `amount = 1` },
    { table: "expenses", mutable: `supplier = 'Garage'`, fact: `amount = 1` },
    { table: "contributions", mutable: `purpose = 'working capital'`, fact: `amount = 1` },
    { table: "debts", mutable: `description = 'chain and sprockets'`, fact: `"initialAmount" = 1` },
    { table: "repayments", mutable: `note = 'paid in two halves'`, fact: `amount = 1` },
    // A sale and a payout hold no free text a correction may touch: their
    // note and reference are facts, and the trigger names only the void trio.
    { table: "motorcycle_sales", mutable: null, fact: `note = 'sold to the garage'` },
    { table: "payouts", mutable: null, fact: `reference = 'PAY-2'` },
    { table: "cash_counts", mutable: null, fact: `"countedAmount" = 1` },
  ] as const;

  async function documents(): Promise<Record<string, string>> {
    const partner = await createPartner();
    const motorcycle = await createMotorcycle({ number: 1 });
    const sold = await createMotorcycle({ number: 2 });
    return {
      revenues: (await writtenRevenue({ motorcycleId: motorcycle.id })).id,
      expenses: (await writtenExpense()).id,
      contributions: (await writtenContribution({ partnerId: partner.id })).id,
      debts: (await writtenDebt()).id,
      repayments: (await writtenRepayment()).id,
      motorcycle_sales: (await writtenSale({ motorcycleId: sold.id })).id,
      payouts: (await writtenPayout({ partnerId: partner.id })).id,
      cash_counts: await counted(),
    };
  }

  it("refuses a change to a fact on each", async () => {
    const ids = await documents();
    for (const { table, fact } of TABLES) {
      await expect(
        db.$executeRawUnsafe(`UPDATE "${table}" SET ${fact} WHERE id = ${literal(ids[table]!)}`),
        table,
      ).rejects.toThrow(/Money facts on a .* cannot change/);
    }
  });

  it("accepts the free text each table lets a manager fill in later", async () => {
    const ids = await documents();
    for (const { table, mutable } of TABLES) {
      if (mutable === null) continue;
      await expect(
        db.$executeRawUnsafe(`UPDATE "${table}" SET ${mutable} WHERE id = ${literal(ids[table]!)}`),
        table,
      ).resolves.toBe(1);
    }
  });
});

describe("a connection event may be scrubbed, and nothing else", () => {
  // The fact and the moment of a connection are the record; the address and
  // the user agent are personal data an erasure clears. Clearing is the only
  // change allowed, and it is one-way: a field put back would let an erasure
  // be undone by whoever asked for it.
  async function event() {
    const manager = await createManager(`connection-${crypto.randomUUID()}@test.local`);
    return db.connectionEvent.create({
      data: {
        userId: manager.id,
        kind: "SIGN_IN",
        ipAddress: "203.0.113.5",
        userAgent: "Firefox on Android",
      },
    });
  }

  it("clears a personal field", async () => {
    const row = await event();
    await expect(
      db.connectionEvent.update({
        where: { id: row.id },
        data: { ipAddress: null, userAgent: null },
      }),
    ).resolves.toMatchObject({ ipAddress: null, userAgent: null });
  });

  it("refuses rewriting one", async () => {
    const row = await event();
    await expect(
      db.connectionEvent.update({ where: { id: row.id }, data: { userAgent: "Chrome" } }),
    ).rejects.toThrow(/may only be cleared/);
  });

  it("refuses changing the identity, the kind or the moment, even for the owner", async () => {
    const row = await event();
    const other = await createManager(`other-${crypto.randomUUID()}@test.local`);
    // The application holds UPDATE on the address and the device alone.
    await expect(
      db.connectionEvent.update({ where: { id: row.id }, data: { kind: "UNLOCK" } }),
    ).rejects.toThrow(/permission denied/i);
    for (const change of [
      `kind = 'UNLOCK'`,
      `"userId" = ${literal(other.id)}`,
      `"occurredAt" = now() - interval '1 day'`,
    ]) {
      await expect(
        asOwner(`UPDATE connection_events SET ${change} WHERE id = ${literal(row.id)}`),
        change,
      ).rejects.toThrow(/append-only except for scrubbing/);
    }
  });

  it("refuses moving its createdAt, rather than quietly putting it back", async () => {
    // The refusal fires before the repair that freezes createdAt: the other
    // way round, the move was undone in silence and never refused.
    const row = await event();
    await expect(
      asOwner(
        `UPDATE connection_events SET "createdAt" = now() - interval '1 day' WHERE id = ${literal(row.id)}`,
      ),
    ).rejects.toThrow(/append-only except for scrubbing/);
  });
});
