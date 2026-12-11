import { describe, expect, it, vi } from "vitest";
import type { SyncOperationStatus, SyncResult } from "@mtm/domain/sync";
import type { QueuedOperation } from "@mtm/domain/validation";
import { CONSECUTIVE_FAILURES_BEFORE_STOPPING, answerBatch } from "./batch";

/**
 * How a reconnection batch is answered, operation by operation.
 *
 * Every answer here decides what a phone forgets. Anything the server did not
 * record must come back as something the device keeps.
 */

let sequence = 0;

function expense(amount = 2500) {
  sequence += 1;
  return {
    kind: "expense",
    payload: {
      clientMutationId: `00000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`,
      date: "2026-09-12",
      category: "FUEL",
      amount,
      account: "CASH",
      description: "Fuel",
    },
  };
}

const idOf = (operation: { payload: { clientMutationId: string } }) =>
  operation.payload.clientMutationId;

const applied = async (operation: QueuedOperation): Promise<SyncResult> => ({
  clientMutationId: operation.payload.clientMutationId,
  status: "applied",
});

describe("answerBatch", () => {
  it("answers every operation by its own id, in order", async () => {
    const operations = [expense(), expense()];
    expect(await answerBatch(operations, applied)).toEqual(
      operations.map((operation) => ({ clientMutationId: idOf(operation), status: "applied" })),
    );
  });

  it("refuses an invalid operation by name and still applies the ones around it", async () => {
    const before = expense();
    const invalid = expense(0);
    const after = expense();
    const apply = vi.fn(applied);

    const results = await answerBatch([before, invalid, after], apply);

    expect(results).toEqual([
      { clientMutationId: idOf(before), status: "applied" },
      {
        clientMutationId: idOf(invalid),
        status: "rejected",
        messageKey: "validation.amountPositive",
      },
      { clientMutationId: idOf(after), status: "applied" },
    ]);
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it("leaves unanswered an operation whose id cannot be read", async () => {
    const good = expense();
    const results = await answerBatch([{ kind: "expense", payload: {} }, 42, good], applied);
    expect(results).toEqual([{ clientMutationId: idOf(good), status: "applied" }]);
  });

  it("moves past a single failure", async () => {
    const [first, second] = [expense(), expense()];
    const apply = vi.fn(async (operation: QueuedOperation): Promise<SyncResult> => ({
      clientMutationId: operation.payload.clientMutationId,
      status: operation.payload.clientMutationId === idOf(first) ? "failed" : "applied",
    }));

    expect(await answerBatch([first, second], apply)).toEqual([
      { clientMutationId: idOf(first), status: "failed" },
      { clientMutationId: idOf(second), status: "applied" },
    ]);
  });

  it("stops trying after failures in a row, and says the rest was skipped rather than failed", async () => {
    const operations = Array.from({ length: CONSECUTIVE_FAILURES_BEFORE_STOPPING + 2 }, () =>
      expense(),
    );
    const apply = vi.fn(async (operation: QueuedOperation): Promise<SyncResult> => ({
      clientMutationId: operation.payload.clientMutationId,
      status: "failed",
    }));

    const results = await answerBatch(operations, apply);

    expect(apply).toHaveBeenCalledTimes(CONSECUTIVE_FAILURES_BEFORE_STOPPING);
    expect(results.map((result) => result.status)).toEqual([
      ...Array<string>(CONSECUTIVE_FAILURES_BEFORE_STOPPING).fill("failed"),
      "skipped",
      "skipped",
    ]);
  });

  it("counts only failures in a row: a refusal or a success in between resets the count", async () => {
    const operations = Array.from({ length: 6 }, () => expense());
    const statuses: SyncOperationStatus[] = [
      "failed",
      "failed",
      "rejected",
      "failed",
      "failed",
      "applied",
    ];
    const apply = vi.fn(async (operation: QueuedOperation): Promise<SyncResult> => ({
      clientMutationId: operation.payload.clientMutationId,
      status: statuses[operations.findIndex((item) => idOf(item) === idOf(operation))]!,
    }));

    const results = await answerBatch(operations, apply);

    expect(apply).toHaveBeenCalledTimes(6);
    expect(results.map((result) => result.status)).toEqual(statuses);
  });
});
