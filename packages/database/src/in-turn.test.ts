import { Pool, type PoolClient } from "pg";
import { describe, expect, it } from "vitest";
import { inTurn, PrismaPgInTurn } from "./in-turn";

/** Resolves on the next turn of the event loop, so two sends can overlap. */
const later = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A transaction that records how many statements it was holding at once. */
function recordingTransaction() {
  let open = 0;
  const seen = { most: 0, order: [] as string[] };
  const send = async (statement: string) => {
    open += 1;
    seen.most = Math.max(seen.most, open);
    await later();
    open -= 1;
    seen.order.push(statement);
    if (statement === "refused") throw new Error("refused by the database");
    return statement;
  };
  const transaction = {
    options: { usePhantomQuery: false },
    queryRaw: send,
    executeRaw: send,
    commit: () => send("commit"),
    async createSavepoint(name: string) {
      await this.executeRaw(`SAVEPOINT ${name}`);
    },
  };
  return { transaction, seen };
}

describe("inTurn", () => {
  it("sends the second statement once the first has been answered", async () => {
    const { transaction, seen } = recordingTransaction();
    const turns = inTurn(transaction);

    const answers = await Promise.all([
      turns.queryRaw("who wrote it"),
      turns.queryRaw("who voided it"),
      turns.executeRaw("its attachments"),
    ]);

    expect(seen.most).toBe(1);
    expect(seen.order).toEqual(["who wrote it", "who voided it", "its attachments"]);
    // Each caller is answered with its own statement's result.
    expect(answers).toEqual(["who wrote it", "who voided it", "its attachments"]);
  });

  it("without it, the same three overlap", async () => {
    const { transaction, seen } = recordingTransaction();
    await Promise.all([
      transaction.queryRaw("a"),
      transaction.queryRaw("b"),
      transaction.executeRaw("c"),
    ]);
    expect(seen.most).toBe(3);
  });

  it("a refused statement fails its caller and lets the next one through", async () => {
    const { transaction, seen } = recordingTransaction();
    const turns = inTurn(transaction);

    const refused = turns.queryRaw("refused");
    const next = turns.queryRaw("after it");

    await expect(refused).rejects.toThrow("refused by the database");
    await expect(next).resolves.toBe("after it");
    expect(seen.most).toBe(1);
  });

  it("ends the transaction after what was sent before it", async () => {
    const { transaction, seen } = recordingTransaction();
    const turns = inTurn(transaction);

    await Promise.all([turns.queryRaw("a read"), turns.commit()]);

    expect(seen.order).toEqual(["a read", "commit"]);
  });

  it("a savepoint takes one turn, not two", async () => {
    const { transaction, seen } = recordingTransaction();
    const turns = inTurn(transaction);

    // It sends through the transaction's own `executeRaw`: waiting for a
    // second turn from inside the first would never end.
    await turns.createSavepoint("before_the_write");

    expect(seen.order).toEqual(["SAVEPOINT before_the_write"]);
  });

  it("leaves everything that sends nothing as it was", () => {
    const { transaction } = recordingTransaction();
    expect(inTurn(transaction).options).toBe(transaction.options);
  });
});

describe("PrismaPgInTurn", () => {
  /**
   * The adapter as the client uses it, on a connection that answers after a
   * turn of the event loop and counts what it holds: no database is needed to
   * see whether two statements were on it at once.
   */
  function poolOfOne() {
    let open = 0;
    const seen = { most: 0, statements: [] as string[] };
    const connection = {
      on: () => connection,
      removeListener: () => connection,
      release: () => undefined,
      async query(statement: { text: string }) {
        open += 1;
        seen.most = Math.max(seen.most, open);
        seen.statements.push(statement.text);
        await later();
        open -= 1;
        return { fields: [], rows: [], rowCount: 0 };
      },
    };
    const pool = new Pool({ connectionString: "postgresql://nobody@127.0.0.1:1/nothing" });
    pool.connect = (() =>
      Promise.resolve(connection as unknown as PoolClient)) as typeof pool.connect;
    return { pool, seen };
  }

  it("starts transactions whose statements never overlap on the connection", async () => {
    const { pool, seen } = poolOfOne();
    const adapter = await new PrismaPgInTurn(pool).connect();
    const transaction = await adapter.startTransaction();

    const read = (sql: string) => transaction.queryRaw({ sql, args: [], argTypes: [] });
    await Promise.all([read("SELECT 1"), read("SELECT 2"), read("SELECT 3")]);
    await transaction.commit();

    expect(seen.statements).toEqual(["BEGIN", "SELECT 1", "SELECT 2", "SELECT 3"]);
    expect(seen.most).toBe(1);
  });
});
