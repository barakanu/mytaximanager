import { describe, expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";
import { withoutCrossRequestBatching } from "./batching";

/**
 * Which reads Prisma may gather into one query.
 *
 * Row-level security answers for the fleet stamped on the connection a query
 * runs on, so a `findUnique` gathered behind another request's ran as that
 * request's fleet. The loader that gathers them is Prisma's own, reached by a
 * path Prisma does not promise to keep: these fail the day it moves.
 */

/** What Prisma's loader is handed for one call. */
function uniqueRead(transaction?: { kind: "itx" | "batch"; id: number }) {
  return {
    ...(transaction ? { transaction } : {}),
    protocolQuery: {
      action: "findUnique",
      modelName: "Motorcycle",
      query: { arguments: { where: { id: "x" } }, selection: { id: true } },
    },
  };
}

function loaderOf(client: PrismaClient) {
  return (
    client as unknown as {
      _requestHandler: {
        dataloader: { options: { batchBy: (request: unknown) => string | undefined } };
      };
    }
  )._requestHandler.dataloader.options;
}

describe("withoutCrossRequestBatching", () => {
  // No query is ever sent: the adapter is not asked for a connection.
  const client = withoutCrossRequestBatching(
    new PrismaClient({ adapter: new PrismaPg({ connectionString: "postgresql://unused" }) }),
  );

  it("sends a unique read outside a transaction on its own", () => {
    expect(loaderOf(client).batchBy(uniqueRead())).toBeUndefined();
  });

  it("still gathers a transaction's own reads, which share its connection", () => {
    expect(loaderOf(client).batchBy(uniqueRead({ kind: "itx", id: 1 }))).toMatch(/^itx-1/);
    expect(loaderOf(client).batchBy(uniqueRead({ kind: "batch", id: 2 }))).toBe("transaction-2");
  });

  it("refuses a client whose loader is not where it was", () => {
    expect(() => withoutCrossRequestBatching({} as PrismaClient)).toThrow(/loader moved/);
  });
});
