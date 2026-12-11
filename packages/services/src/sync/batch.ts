import type { SyncResult } from "@mtm/domain/sync";
import { type QueuedOperation, parseQueuedOperation } from "@mtm/domain/validation";
import type { Actor } from "../shared/actor";
import { applyQueuedOperation } from "./apply";

/**
 * Applying a reconnection batch, one operation at a time.
 *
 * Not one transaction, on purpose: one bad entry in a reconnection batch must
 * not keep the twenty good ones behind it from landing. Each operation is
 * validated on its own and answered on its own (`SyncOperationStatus` in
 * `@mtm/domain/sync` says what each answer means to the device), so the device
 * knows exactly what to drop, what to keep and show, and what to send again.
 * An operation whose id cannot be read is not answered at all: the device
 * keeps whatever it sent and did not hear about.
 */

/**
 * Unexpected failures in a row after which the rest of the batch is not tried.
 *
 * One poisoned entry must not hold up the ones behind it, so a single failure
 * moves on. Several in a row mean the database, not the data: trying the
 * remaining hundred against it would only keep the device waiting for an
 * answer it already has. What is left is answered `skipped`, not `failed`, so
 * the device does not push it back alongside the entries that did fail — and a
 * few entries that fail every time cannot keep everything queued behind them.
 */
export const CONSECUTIVE_FAILURES_BEFORE_STOPPING = 3;

/** Answers a batch operation by operation, with `apply` recording each valid one. */
export async function answerBatch(
  operations: readonly unknown[],
  apply: (operation: QueuedOperation) => Promise<SyncResult>,
): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  let consecutiveFailures = 0;

  for (const raw of operations) {
    const parsed = parseQueuedOperation(raw);

    if (!parsed.valid) {
      if (parsed.clientMutationId) {
        results.push({
          clientMutationId: parsed.clientMutationId,
          status: "rejected",
          messageKey: parsed.messageKey,
        });
      }
      continue;
    }

    const clientMutationId = parsed.operation.payload.clientMutationId;
    if (consecutiveFailures >= CONSECUTIVE_FAILURES_BEFORE_STOPPING) {
      results.push({ clientMutationId, status: "skipped" });
      continue;
    }

    const result = await apply(parsed.operation);
    consecutiveFailures = result.status === "failed" ? consecutiveFailures + 1 : 0;
    results.push(result);
  }

  return results;
}

/**
 * Records a batch the device sent, as `actor`: the account whose session sent
 * it, never one the payload could name — and each writer refuses it again if
 * it may not record the fleet's day.
 */
export function applySyncBatch(
  operations: readonly unknown[],
  actor: Actor,
): Promise<SyncResult[]> {
  return answerBatch(operations, (operation) => applyQueuedOperation(operation, actor));
}
