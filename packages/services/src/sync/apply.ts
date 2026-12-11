import type { SyncResult } from "@mtm/domain/sync";
import { type QueuedOperation, splitCorrection } from "@mtm/domain/validation";
import { recordCashCount } from "../documents/cash-counts";
import { correctDebt, createDebt } from "../documents/debts";
import { correctExpense, recordExpense } from "../documents/expenses";
import { correctRepayment, recordRepayment } from "../documents/repayments";
import { recordRevenueWithRetention } from "../documents/retention";
import { correctRevenue, recordRevenue, recordRevenueWithTakingsCost } from "../documents/revenues";
import { recordTransfer } from "../ledger/movements";
import type { Actor } from "../shared/actor";
import { describeFailure } from "../shared/failures";

/**
 * Applying one operation the device queued.
 *
 * Which writer takes which kind is the services' knowledge, not a route's: the
 * table below is the whole of it. Every writer replays through `recordOnce`,
 * so an operation the server already holds answers `duplicate` whoever sends
 * it again, and the device can forget it.
 */

type Kind = QueuedOperation["kind"];
type PayloadOf = { [K in Kind]: Extract<QueuedOperation, { kind: K }>["payload"] };
type Writer<K extends Kind> = (
  payload: PayloadOf[K],
  actor: Actor,
) => Promise<{ readonly alreadyRecorded: boolean }>;

/** Which writer records each kind of queued operation. Corrections name the live document. */
const WRITERS: { readonly [K in Kind]: Writer<K> } = {
  revenue: recordRevenue,
  revenue_with_arrears: recordRevenue,
  expense: recordExpense,
  transfer: recordTransfer,
  debt: createDebt,
  repayment: recordRepayment,
  cash_count: recordCashCount,
  revenue_with_retention: recordRevenueWithRetention,
  revenue_with_takings_cost: recordRevenueWithTakingsCost,
  correct_revenue_with_takings_cost: (payload, actor) => {
    const { id, changeReason, input } = splitCorrection(payload);
    const { takingsCost, dropTakingsCost, ...revenue } = input;
    return correctRevenue(
      id,
      revenue,
      changeReason,
      actor,
      takingsCost ?? (dropTakingsCost ? "drop" : "carry"),
    );
  },
  correct_revenue: (payload, actor) => {
    const { id, changeReason, input } = splitCorrection(payload);
    return correctRevenue(id, input, changeReason, actor);
  },
  correct_revenue_with_arrears: (payload, actor) => {
    const { id, changeReason, input } = splitCorrection(payload);
    return correctRevenue(id, input, changeReason, actor);
  },
  correct_expense: (payload, actor) => {
    const { id, changeReason, input } = splitCorrection(payload);
    return correctExpense(id, input, changeReason, actor);
  },
  correct_debt: (payload, actor) => {
    const { id, changeReason, input } = splitCorrection(payload);
    return correctDebt(id, input, changeReason, actor);
  },
  correct_repayment: (payload, actor) => {
    const { id, changeReason, input } = splitCorrection(payload);
    return correctRepayment(id, input, changeReason, actor);
  },
};

function write<K extends Kind>(kind: K, payload: PayloadOf[K], actor: Actor) {
  return WRITERS[kind](payload, actor);
}

/**
 * Records one queued operation and answers for it by its mutation id.
 *
 * - The writer's own refusal (`AppError`) is `rejected` with its key and
 *   parameters: the data will not be taken as it stands.
 * - A refusal the database will repeat on every retry — a CHECK, an EXCLUDE,
 *   a trigger or a unique the writer did not name — is `rejected` with the
 *   generic conflict key. Retried for ever, it would hide the problem from the
 *   manager; the constraint's own name stays out of the answer, since it names
 *   internal schema.
 * - Anything else says nothing about the data — a database blip, a
 *   programming error — and is `failed`: the device keeps it and tries again.
 *   Marking it rejected would ask the manager to discard money that may be
 *   perfectly valid. It is logged by the error's name alone, never a message
 *   that might carry an amount or a name.
 */
export async function applyQueuedOperation(
  operation: QueuedOperation,
  actor: Actor,
): Promise<SyncResult> {
  const clientMutationId = operation.payload.clientMutationId;
  try {
    const { alreadyRecorded } = await write(operation.kind, operation.payload, actor);
    return { clientMutationId, status: alreadyRecorded ? "duplicate" : "applied" };
  } catch (error) {
    const failure = describeFailure(error, "sync.apply.failed", { clientMutationId });
    if (failure.kind === "unexpected") return { clientMutationId, status: "failed" };
    return {
      clientMutationId,
      status: "rejected",
      messageKey: failure.messageKey,
      ...(failure.params ? { params: failure.params } : {}),
    };
  }
}
