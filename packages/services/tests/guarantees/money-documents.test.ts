import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION } from "@mtm/domain";
import { triggersOn } from "../support/catalogue";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  literal,
  resetDatabase,
  writtenDebt,
} from "../support/helpers";

/**
 * The money documents, each held to the same five rules.
 *
 * A document is born live, posted to the ledger in the transaction that writes
 * it, reversed whole when it is voided, frozen once voided, and replaced only
 * by a successor on its own lineage. Each rule is one function the tables
 * share, fed by one trigger per table: proving a rule on the table that
 * happened to be at hand and assuming the others is how a table added later
 * goes unguarded. So the tables are read from the schema — every one with a
 * `voidedAt` and a lineage — and every rule is tried on each of them, with no
 * service in the way, and its trigger read back from the catalogue by name.
 */

const DAY = "2026-09-07";
const TARGET = OPERATION.defaultDailyTarget;
const MAINTENANCE = OPERATION.defaultMaintenanceShare;

/** What a document's rows reference, made once per test. */
interface Fixture {
  readonly managerId: string;
  readonly partnerId: string;
  readonly motorcycleId: string;
  readonly soldId: string;
  readonly driverId: string;
  readonly supplierDebtId: string;
}

type Value = string | number | null;

/** One kind of money document, as the database stores it. */
interface MoneyTable {
  readonly table: string;
  /** The ledger column that names a row of it. */
  readonly column: string;
  /** A live row, bar its id and its lineage. */
  row(fixture: Fixture): Record<string, Value>;
  /** The lines that post it, as its service writes them. */
  lines(fixture: Fixture): readonly Record<string, Value>[];
}

const TABLES: readonly MoneyTable[] = [
  {
    table: "revenues",
    column: "revenueId",
    row: ({ motorcycleId }) => ({
      date: DAY,
      motorcycleId,
      amount: TARGET,
      type: "FULL_DAY",
      target: TARGET,
      cashShare: TARGET - MAINTENANCE,
      maintenanceShare: MAINTENANCE,
    }),
    lines: () => [
      { kind: "REVENUE", account: "CASH", amount: TARGET - MAINTENANCE },
      { kind: "REVENUE", account: "MAINTENANCE_FUND", amount: MAINTENANCE },
    ],
  },
  {
    table: "expenses",
    column: "expenseId",
    row: () => ({
      date: DAY,
      category: "FUEL",
      amount: 1_000,
      account: "CASH",
      description: "Fuel",
    }),
    lines: () => [{ kind: "EXPENSE", account: "CASH", amount: -1_000 }],
  },
  {
    table: "contributions",
    column: "contributionId",
    row: ({ partnerId }) => ({ date: DAY, partnerId, amount: 100_000 }),
    lines: () => [{ kind: "CONTRIBUTION", account: "CASH", amount: 100_000 }],
  },
  {
    // A driver advance: a supplier balance moves no cash when it is opened,
    // so it has no line to post, reverse or forget.
    table: "debts",
    column: "debtId",
    row: ({ driverId }) => ({
      type: "DRIVER_LOAN",
      driverId,
      initialAmount: 20_000,
      contractedOn: DAY,
    }),
    lines: () => [{ kind: "LOAN", account: "CASH", amount: -20_000 }],
  },
  {
    table: "repayments",
    column: "repaymentId",
    row: ({ supplierDebtId }) => ({
      debtId: supplierDebtId,
      date: DAY,
      amount: 10_000,
      account: "CASH",
    }),
    lines: () => [{ kind: "REPAYMENT", account: "CASH", amount: -10_000 }],
  },
  {
    table: "motorcycle_sales",
    column: "saleId",
    row: ({ soldId }) => ({ motorcycleId: soldId, date: DAY, amount: 200_000, account: "CASH" }),
    lines: () => [{ kind: "SALE", account: "CASH", amount: 200_000 }],
  },
  {
    table: "payouts",
    column: "payoutId",
    row: ({ partnerId }) => ({ date: DAY, partnerId, amount: 50_000, account: "CASH" }),
    lines: () => [{ kind: "PAYOUT", account: "CASH", amount: -50_000 }],
  },
  {
    table: "cash_counts",
    column: "cashCountId",
    row: () => ({
      date: DAY,
      account: "CASH",
      countedAmount: 1_000,
      bookBalance: 0,
      variance: 1_000,
      note: "counted",
    }),
    lines: () => [{ kind: "ADJUSTMENT", account: "CASH", amount: 1_000, note: "counted" }],
  },
];

let fixture: Fixture;

beforeEach(async () => {
  await resetDatabase();
  const sold = await createMotorcycle({ number: 2 });
  await db.motorcycle.update({
    where: { id: sold.id },
    data: { status: "SOLD", leftServiceOn: new Date(`${DAY}T00:00:00.000Z`) },
  });
  fixture = {
    managerId: (await createManager()).id,
    partnerId: (await createPartner()).id,
    motorcycleId: (await createMotorcycle({ number: 1 })).id,
    soldId: sold.id,
    driverId: (await createDriver()).id,
    supplierDebtId: (await writtenDebt()).id,
  };
});

// ------------------------------------------------------------ Writing by hand

function sqlValue(value: Value): string {
  if (value === null) return "NULL";
  return typeof value === "number" ? String(value) : literal(value);
}

function insert(table: string, values: Record<string, Value>): string {
  const columns = Object.keys(values).map((column) => `"${column}"`);
  return `INSERT INTO "${table}" (${columns.join(", ")})
          VALUES (${Object.values(values).map(sqlValue).join(", ")})`;
}

/** The row of `money`, with `id` and whatever `extra` says, as one statement. */
function documentRow(money: MoneyTable, id: string, extra: Record<string, Value> = {}): string {
  return insert(money.table, {
    id,
    clientMutationId: crypto.randomUUID(),
    ...money.row(fixture),
    ...extra,
  });
}

/** The lines posting the document `id`, on its own day. */
function postingOf(money: MoneyTable, id: string): string[] {
  return money
    .lines(fixture)
    .map((line) =>
      insert("ledger_entries", { id: crypto.randomUUID(), date: DAY, ...line, [money.column]: id }),
    );
}

/** Runs `statements` in one transaction, on the application's connection. */
async function inOneTransaction(statements: readonly string[]): Promise<void> {
  await db.$transaction(async (tx) => {
    for (const statement of statements) await tx.$executeRawUnsafe(statement);
  });
}

/** A live document of `money`, posted as its service would post it. */
async function written(money: MoneyTable): Promise<string> {
  const id = crypto.randomUUID();
  await inOneTransaction([documentRow(money, id), ...postingOf(money, id)]);
  return id;
}

/** The void and the reversal of every standing line, in one transaction, as a void is made. */
async function voided(money: MoneyTable, id: string): Promise<void> {
  await inOneTransaction([
    `UPDATE "${money.table}"
        SET "voidedAt" = now(), "voidedById" = ${literal(fixture.managerId)},
            "voidReason" = 'typed twice'
      WHERE id = ${literal(id)}`,
    `INSERT INTO ledger_entries (id, account, amount, date, kind, "reversesId", "${money.column}")
     SELECT gen_random_uuid(), account, -amount, date, 'REVERSAL', id, "${money.column}"
       FROM ledger_entries
      WHERE "${money.column}" = ${literal(id)} AND "reversesId" IS NULL`,
  ]);
}

// --------------------------------------------------------------------- Rules

describe("the money documents", () => {
  it("are the tables with a voidedAt and a lineage, and no other", async () => {
    // A stand-down or a suspension declared by mistake is voided too, but it is
    // master data corrected in place: no lineage, no successor, no ledger.
    const found = await db.$queryRaw<{ table_name: string }[]>`
      SELECT v.table_name FROM information_schema.columns v
        JOIN information_schema.columns l
          ON l.table_schema = v.table_schema AND l.table_name = v.table_name
         AND l.column_name = 'lineageId'
       WHERE v.table_schema = 'public' AND v.column_name = 'voidedAt'
       ORDER BY 1
    `;
    expect(found.map((row) => row.table_name)).toEqual(TABLES.map((money) => money.table).sort());
  });

  it("each carry the five rules, by name, enabled, over the one function each rule is", async () => {
    const triggers = await triggersOn(TABLES.map((money) => money.table));
    const on = (table: string, name: string) =>
      triggers.find((trigger) => trigger.table === table && trigger.name === `${table}_${name}`);

    for (const { table, column } of TABLES) {
      expect(on(table, "are_born_live"), table).toMatchObject({
        function: "reject_record_born_voided",
        enabled: true,
      });
      expect(on(table, "are_posted"), table).toMatchObject({
        function: "check_record_is_posted",
        enabled: true,
        deferred: true,
      });
      expect(on(table, "void_is_reversed"), table).toMatchObject({
        function: "check_voided_record_is_reversed",
        args: [column],
        enabled: true,
        deferred: true,
      });
      expect(on(table, "voided_are_frozen"), table).toMatchObject({
        function: "reject_voided_document_mutation",
        enabled: true,
      });
      expect(on(table, "correction_is_coherent"), table).toMatchObject({
        function: "money_document_correction_is_coherent",
        enabled: true,
      });
      expect(on(table, "lineage_on_insert"), table).toMatchObject({
        function: "money_document_lineage_on_insert",
        enabled: true,
      });
    }
  });
});

describe.each(TABLES)("a row of $table", (money) => {
  it("is written live, never voided from the start", async () => {
    const id = crypto.randomUUID();
    await expect(
      inOneTransaction([
        documentRow(money, id, {
          voidedAt: new Date().toISOString(),
          voidedById: fixture.managerId,
          voidReason: "typed twice",
        }),
        ...postingOf(money, id),
      ]),
    ).rejects.toThrow(/written live and voided afterwards/);
  });

  it("is posted to the ledger in the transaction that writes it", async () => {
    await expect(inOneTransaction([documentRow(money, crypto.randomUUID())])).rejects.toThrow(
      /must be posted to the ledger in the same transaction/,
    );
    await expect(written(money)).resolves.toBeTruthy();
  });

  it("is voided with every line reversed, never with one left standing", async () => {
    const id = await written(money);
    await expect(
      inOneTransaction([
        `UPDATE "${money.table}"
            SET "voidedAt" = now(), "voidedById" = ${literal(fixture.managerId)},
                "voidReason" = 'typed twice'
          WHERE id = ${literal(id)}`,
      ]),
    ).rejects.toThrow(/still has a ledger line that was not reversed/);
    await expect(voided(money, id)).resolves.toBeUndefined();
  });

  it("is frozen once voided: the void cannot be cleared", async () => {
    const id = await written(money);
    await voided(money, id);
    await expect(
      db.$executeRawUnsafe(
        `UPDATE "${money.table}"
            SET "voidedAt" = NULL, "voidedById" = NULL, "voidReason" = NULL
          WHERE id = ${literal(id)}`,
      ),
    ).rejects.toThrow(/A voided record cannot be modified/);
  });

  it("is replaced only by a successor on its lineage, of a voided predecessor", async () => {
    const predecessor = await written(money);
    await voided(money, predecessor);
    const live = await written(money);
    const successor = (correctsId: string, lineageId: string) =>
      db.$executeRawUnsafe(documentRow(money, crypto.randomUUID(), { correctsId, lineageId }));

    // An original is its own lineage.
    const [stored] = await db.$queryRawUnsafe<{ lineageId: string }[]>(
      `SELECT "lineageId" FROM "${money.table}" WHERE id = ${literal(predecessor)}`,
    );
    expect(stored?.lineageId).toBe(predecessor);

    await expect(successor(live, live)).rejects.toThrow(/must replace a voided document/);
    await expect(successor(predecessor, live)).rejects.toThrow(
      /must stay on its predecessor's lineage/,
    );
    await expect(successor(crypto.randomUUID(), predecessor)).rejects.toThrow(
      /names an unknown predecessor/,
    );
  });
});
