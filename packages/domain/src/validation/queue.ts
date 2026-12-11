import { z } from "zod";
import { SYNC_BATCH_LIMIT } from "../sync";
import {
  correctDebtInputSchema,
  correctExpenseInputSchema,
  correctRepaymentInputSchema,
  correctRevenueInputSchema,
  correctRevenueWithArrearsInputSchema,
  correctRevenueWithTakingsCostInputSchema,
} from "./corrections";
import { cashCountInputSchema } from "./cash-count";
import {
  debtInputSchema,
  expenseInputSchema,
  repaymentInputSchema,
  revenueInputSchema,
  revenueWithArrearsInputSchema,
  revenueWithRetentionInputSchema,
  revenueWithTakingsCostInputSchema,
  transferInputSchema,
} from "./money";
import { GENERIC_REFUSAL, fieldMessageKeys, isCatalogueKey } from "./primitives";

/** The device's queue, as the server reads it on reconnection. */

/** One queued operation, as sent by the device on reconnection. */
export const queuedOperationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("revenue"), payload: revenueInputSchema }),
  z.object({ kind: z.literal("revenue_with_arrears"), payload: revenueWithArrearsInputSchema }),
  z.object({
    kind: z.literal("revenue_with_takings_cost"),
    payload: revenueWithTakingsCostInputSchema,
  }),
  z.object({ kind: z.literal("expense"), payload: expenseInputSchema }),
  z.object({ kind: z.literal("transfer"), payload: transferInputSchema }),
  z.object({ kind: z.literal("debt"), payload: debtInputSchema }),
  z.object({ kind: z.literal("repayment"), payload: repaymentInputSchema }),
  z.object({ kind: z.literal("cash_count"), payload: cashCountInputSchema }),
  z.object({ kind: z.literal("correct_revenue"), payload: correctRevenueInputSchema }),
  z.object({
    kind: z.literal("correct_revenue_with_arrears"),
    payload: correctRevenueWithArrearsInputSchema,
  }),
  z.object({
    kind: z.literal("correct_revenue_with_takings_cost"),
    payload: correctRevenueWithTakingsCostInputSchema,
  }),
  z.object({ kind: z.literal("correct_expense"), payload: correctExpenseInputSchema }),
  z.object({ kind: z.literal("correct_debt"), payload: correctDebtInputSchema }),
  z.object({ kind: z.literal("correct_repayment"), payload: correctRepaymentInputSchema }),
  z.object({
    kind: z.literal("revenue_with_retention"),
    payload: revenueWithRetentionInputSchema,
  }),
]);
/**
 * The batch's envelope, and nothing inside it.
 *
 * Each operation is judged on its own by `parseQueuedOperation`. Validating the
 * batch as one would let a single entry the server no longer accepts — queued
 * under an older release, say — fail the request, and the device would send the
 * same poisoned batch on every reconnection while every good entry behind it
 * waited for ever.
 */
export const syncBatchSchema = z.object({
  operations: z.array(z.unknown()).min(1).max(SYNC_BATCH_LIMIT),
});

export type QueuedOperation = z.infer<typeof queuedOperationSchema>;

/**
 * An operation as the device holds it: what the form built, before anything
 * parsed it. Its days are the strings the date inputs held — possibly empty,
 * possibly malformed — and only `parseQueuedOperation` turns them into
 * business days, on the device before it keeps the entry and again on arrival.
 */
export type QueuedOperationDraft = z.input<typeof queuedOperationSchema>;

type ParsedQueuedOperation =
  | { readonly valid: true; readonly operation: QueuedOperation }
  | {
      readonly valid: false;
      /** The id the device filed it under, when one can be read, so it can be named back. */
      readonly clientMutationId: string | null;
      readonly messageKey: string;
      /**
       * The same refusals, one per payload field, keyed the way a form names
       * its inputs (`amount`, `date`), so the form still showing what was
       * typed can put each one beside the field it is about. A refusal that
       * is not about one field — the kind, the payload as a whole — is under
       * `_`, as `fieldMessageKeys` files it.
       */
      readonly fieldErrors: Record<string, string>;
    };

/** Longest id echoed back: enough for any UUID, too short to reflect a payload. */
const ECHOED_ID_MAX_LENGTH = 64;

/**
 * One queued operation judged: parsed, or refused with a catalogue key — the
 * other exit of the schemas, held to the same rule as `fieldMessageKeys`.
 */
export function parseQueuedOperation(raw: unknown): ParsedQueuedOperation {
  const parsed = queuedOperationSchema.safeParse(raw);
  if (parsed.success) return { valid: true, operation: parsed.data };

  const firstKey = parsed.error.issues.map((issue) => issue.message).find(isCatalogueKey);

  return {
    valid: false,
    clientMutationId: echoedMutationId(raw),
    messageKey: firstKey ?? GENERIC_REFUSAL,
    fieldErrors: payloadFieldKeys(parsed.error),
  };
}

/** The prefix every field of a queued operation's payload carries in a Zod path. */
const PAYLOAD_PREFIX = "payload.";

/**
 * `fieldMessageKeys` for a queued operation, keyed as the form knows the
 * fields: `payload.amount` is the form's `amount`. Anything outside the
 * payload — the kind, a payload that is not an object — is not a field a form
 * renders, and is filed under `_` with the other refusals about the whole.
 */
function payloadFieldKeys(error: z.ZodError): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const [path, key] of Object.entries(fieldMessageKeys(error))) {
    const field = path.startsWith(PAYLOAD_PREFIX) ? path.slice(PAYLOAD_PREFIX.length) : "_";
    keys[field] ??= key;
  }
  return keys;
}

function echoedMutationId(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return null;
  const payload = (raw as { payload?: unknown }).payload;
  if (typeof payload !== "object" || payload === null) return null;
  const id = (payload as { clientMutationId?: unknown }).clientMutationId;
  return typeof id === "string" && id.length > 0 && id.length <= ECHOED_ID_MAX_LENGTH ? id : null;
}
