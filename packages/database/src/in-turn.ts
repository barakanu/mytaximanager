import { PrismaPg } from "@prisma/adapter-pg";

/**
 * One statement at a time on a transaction's connection.
 *
 * A transaction holds one connection, and a connection answers one statement
 * at a time. Prisma's interpreter does not wait: a read that loads two
 * relations — a record with who wrote it and who voided it — sends both
 * queries at once (`Promise.all` over a join's children), and inside a
 * transaction both land on that one connection. `pg` queues the second behind
 * the first, says so once per process (`Calling client.query() when the client
 * is already executing a query is deprecated`) and removes the queue in its
 * next major version.
 *
 * So the waiting is done here, where it is ours: every call that sends
 * something on the transaction's connection takes its turn after the one
 * before it has been answered. Outside a transaction nothing changes — each
 * query takes a connection of its own from the pool.
 */

/** What a transaction sends on its connection, or ends it with. */
const SENDS: ReadonlySet<string | symbol> = new Set([
  "queryRaw",
  "executeRaw",
  "commit",
  "rollback",
  "createSavepoint",
  "rollbackToSavepoint",
  "releaseSavepoint",
]);

type Send = (...args: unknown[]) => Promise<unknown>;

export function inTurn<T extends object>(transaction: T): T {
  let answered: Promise<unknown> = Promise.resolve();
  return new Proxy(transaction, {
    get(target, property) {
      const member: unknown = Reflect.get(target, property, target);
      if (typeof member !== "function" || !SENDS.has(property)) return member;
      return (...args: unknown[]) => {
        // On the transaction itself, not on this stand-in: a savepoint sends
        // through `executeRaw`, and would otherwise wait for its own turn.
        const turn = answered.then(() => (member as Send).apply(target, args));
        // A refused statement ends its own turn and nobody else's.
        answered = turn.catch(() => undefined);
        return turn;
      };
    },
  });
}

/** The pg adapter, with every transaction it starts taking its statements in turn. */
export class PrismaPgInTurn extends PrismaPg {
  override async connect(): ReturnType<PrismaPg["connect"]> {
    const adapter = await super.connect();
    const startTransaction = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (...args) => inTurn(await startTransaction(...args));
    return adapter;
  }
}
