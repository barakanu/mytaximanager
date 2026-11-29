"use server";

import {
  recordAdjustment,
  revertChange,
  eventAsksForPasswordToRevert,
  voidLedgerGroup,
} from "@mtm/services";
import { adjustmentInputSchema, revertChangeInputSchema } from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
import { requireRecentPassword } from "@/lib/reauth";
import {
  type FormState,
  OK,
  afterCreate,
  failure,
  formRefusal,
  revalidateEverything,
  voidEntry,
} from "@/lib/form-action";
import { amounts, text } from "@/lib/form-fields";

/**
 * Server actions for the journal itself: an adjustment that reconciles a
 * balance, a movement between the accounts cancelled, and a change undone.
 * All three are a manager's.
 */

export async function createAdjustment(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const money = await amounts(formData, { amount: "operating" });
  if ("refusal" in money) return money.refusal;
  const parsed = adjustmentInputSchema.safeParse({
    clientMutationId: text(formData, "clientMutationId"),
    date: text(formData, "date"),
    account: text(formData, "account"),
    // A direction rather than a sign: a stray minus on a phone keyboard would
    // reverse an entry nobody can afterwards delete.
    direction: text(formData, "direction"),
    ...money.values,
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await recordAdjustment(parsed.data, user);
  } catch (error) {
    return failure(error, "ledger.adjustment.create.failed");
  }
  revalidateEverything();
  return afterCreate("adjustment");
}

/** A transfer or an adjustment cancelled, both legs at once. */
export const voidLedgerGroupEntry = voidEntry(
  "ledger.movement.void.failed",
  managerForAction,
  (input, user) => voidLedgerGroup(input.id, input.reason, user),
);

/** Restoring a record to what one audit event says it was before. */
export async function revertChangeEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = revertChangeInputSchema.safeParse({
    auditEventId: text(formData, "auditEventId"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  // Putting back the operating terms or an advance's write-off is the act the
  // forms that made them guard with the password (`asksForPasswordToRevert`).
  if (await eventAsksForPasswordToRevert(parsed.data.auditEventId)) {
    const unconfirmed = await requireRecentPassword(user, formData);
    if (unconfirmed) return unconfirmed;
  }

  try {
    await revertChange(parsed.data.auditEventId, parsed.data.reason, user);
  } catch (error) {
    return failure(error, "ledger.revert.failed");
  }
  revalidateEverything();
  return OK;
}
