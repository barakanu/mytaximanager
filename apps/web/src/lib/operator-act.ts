import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type FormState, OK, type OperatorActState, failure } from "@/lib/form-action";
import { text } from "@/lib/form-fields";
import { requireRecentPassword } from "@/lib/reauth";
import { type SignedInUser, isFormAnswer, operatorForAction } from "@/lib/session";

/**
 * The one shape of a console action: the operator checked, the fleet the form
 * names read, the act run inside a `try` whose failure the form shows, and the
 * console revalidated. `act` answers a refusal of its own fields, or null.
 */
export function operatorAct(
  event: string,
  act: (operatorId: string, fleetId: string, formData: FormData) => Promise<FormState | null>,
): (previous: FormState, formData: FormData) => Promise<FormState> {
  return async (_previous, formData) => {
    const operator = await operatorForAction();
    if (isFormAnswer(operator)) return operator;
    const fleetId = z.uuid().safeParse(text(formData, "fleetId"));
    if (!fleetId.success) return { errorKey: "errors.INVALID_INPUT" };
    try {
      const refused = await act(operator.id, fleetId.data, formData);
      if (refused) return refused;
    } catch (error) {
      return failure(error, event);
    }
    revalidatePath("/admin", "layout");
    return OK;
  };
}

interface AccountAct {
  readonly event: string;
  readonly reauth: boolean;
  readonly run: (
    operator: SignedInUser,
    accountId: string,
    reason: string,
    formData: FormData,
  ) => Promise<OperatorActState>;
}

/**
 * The one shape of a support-desk act on one account: the operator checked,
 * the account the form names read, the reason required, the password asked
 * again when the act hands the account over or ends its sessions, the act run
 * inside a `try` whose failure the form shows, and the console revalidated.
 */
export function accountAct({ event, reauth, run }: AccountAct) {
  return async (_previous: OperatorActState, formData: FormData): Promise<OperatorActState> => {
    const operator = await operatorForAction();
    if (isFormAnswer(operator)) return operator;
    const accountId = z.uuid().safeParse(text(formData, "accountId"));
    if (!accountId.success) return { errorKey: "errors.INVALID_INPUT" };
    const reason = text(formData, "reason");
    if (!reason) return { fieldErrors: { reason: "common.requiredField" } };
    if (reauth) {
      const unconfirmed = await requireRecentPassword(operator, formData);
      if (unconfirmed) return unconfirmed;
    }
    let answer: OperatorActState;
    try {
      answer = await run(operator, accountId.data, reason, formData);
    } catch (error) {
      return failure(error, event);
    }
    revalidatePath("/admin", "layout");
    return answer;
  };
}
