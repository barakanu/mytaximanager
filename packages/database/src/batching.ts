import type { PrismaClient } from "./generated/prisma/client";

interface BatchedRequest {
  readonly transaction?: unknown;
}

interface WithDataloader {
  readonly _requestHandler?: {
    readonly dataloader?: {
      readonly options?: { batchBy: (request: BatchedRequest) => string | undefined };
    };
  };
}

/**
 * Sends every `findUnique` outside a transaction on its own.
 *
 * Prisma gathers the `findUnique` calls made in one tick into one query, sent
 * from the context of the first of them. Row-level security reads the fleet
 * from the connection that query runs on, so a call from one request batched
 * behind another's ran with the other's fleet — or with none, when the first
 * was a component that had not bound one — and came back empty. A
 * transaction's own calls are still gathered: they share its connection and
 * its fleet. Prisma's loader is internal; `batching.test.ts` fails if it moves.
 */
export function withoutCrossRequestBatching(client: PrismaClient): PrismaClient {
  const options = (client as unknown as WithDataloader)._requestHandler?.dataloader?.options;
  if (!options) {
    throw new Error("Prisma's request loader moved: `withoutCrossRequestBatching` needs updating");
  }
  const batchBy = options.batchBy.bind(options);
  options.batchBy = (request) => (request.transaction ? batchBy(request) : undefined);
  return client;
}
