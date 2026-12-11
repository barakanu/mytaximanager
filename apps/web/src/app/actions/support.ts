"use server";

import { revalidatePath } from "next/cache";
import {
  closeAccountAccess,
  grantOperator,
  resetAccountPasswordAsOperator,
  revokeOperator,
  sendAccountResetLink,
  sendOperatorTestMail,
  unblockAccountSignIn,
} from "@mtm/services";
import { type OperatorActState, failure } from "@/lib/form-action";
import { text } from "@/lib/form-fields";
import { accountAct } from "@/lib/operator-act";
import { requireRecentPassword } from "@/lib/reauth";
import { isFormAnswer, operatorForAction } from "@/lib/session";

/**
 * The console's support desk and roster: what an operator does to an account
 * or to who runs the platform. Every act names the account by id and says why
 * in the operator's words; the services refuse a blank reason, an account the
 * operator may not touch, and anyone who is not an operator — and the
 * database refuses them again. The acts that hand an account to somebody or
 * end its sessions ask for the operator's password again first.
 */

/** The link to choose a new password, mailed to the account's address. */
export const sendResetLinkAsOperator = accountAct({
  event: "admin.support.link.failed",
  reauth: false,
  run: async (operator, accountId, reason) => {
    const { sent, email } = await sendAccountResetLink(operator.id, accountId, reason);
    return { ok: true, notice: sent ? "admin.linkSent" : "admin.linkNotSent", params: { email } };
  },
});

/** A temporary password, shown once. */
export const issueTemporaryPasswordAsOperator = accountAct({
  event: "admin.support.password.failed",
  reauth: true,
  run: async (operator, accountId, reason) => {
    const { temporaryPassword } = await resetAccountPasswordAsOperator(
      operator.id,
      accountId,
      reason,
    );
    return { ok: true, temporaryPassword };
  },
});

/** The sign-in block lifted. */
export const unblockSignInAsOperator = accountAct({
  event: "admin.support.unblock.failed",
  reauth: false,
  run: async (operator, accountId, reason) => {
    await unblockAccountSignIn(operator.id, accountId, reason);
    return { ok: true, notice: "admin.unblocked" };
  },
});

/** Signed out everywhere; second factors too when the telephone is lost. */
export const closeAccessAsOperator = accountAct({
  event: "admin.support.close.failed",
  reauth: true,
  run: async (operator, accountId, reason, formData) => {
    const closed = await closeAccountAccess(operator.id, accountId, reason, {
      factors: formData.get("factors") === "on",
    });
    return {
      ok: true,
      notice: "admin.accessClosed",
      params: { sessions: closed.sessions, passkeys: closed.passkeys, totp: closed.totp },
    };
  },
});

/** Somebody else stops running the platform. */
export const revokeOperatorAsOperator = accountAct({
  event: "admin.roster.revoke.failed",
  reauth: true,
  run: async (operator, accountId, reason) => {
    await revokeOperator(operator.id, accountId, reason);
    return { ok: true, notice: "admin.operatorRevoked" };
  },
});

/** An account, named by handle or address, starts running the platform. */
export async function grantOperatorAsOperator(
  _previous: OperatorActState,
  formData: FormData,
): Promise<OperatorActState> {
  const operator = await operatorForAction();
  if (isFormAnswer(operator)) return operator;
  const identifier = text(formData, "identifier");
  if (!identifier) return { fieldErrors: { identifier: "common.requiredField" } };
  const reason = text(formData, "reason");
  if (!reason) return { fieldErrors: { reason: "common.requiredField" } };
  const unconfirmed = await requireRecentPassword(operator, formData);
  if (unconfirmed) return unconfirmed;
  let granted: { readonly alreadyOperator: boolean };
  try {
    granted = await grantOperator(operator.id, identifier, reason);
  } catch (error) {
    return failure(error, "admin.roster.grant.failed");
  }
  revalidatePath("/admin", "layout");
  return {
    ok: true,
    notice: granted.alreadyOperator ? "admin.operatorAlready" : "admin.operatorGranted",
  };
}

/** A short mail to the operator, to see the relay deliver. */
export async function sendTestMailAsOperator(
  _previous: OperatorActState,
  _formData: FormData,
): Promise<OperatorActState> {
  const operator = await operatorForAction();
  if (isFormAnswer(operator)) return operator;
  try {
    const { sent, email } = await sendOperatorTestMail(operator.id);
    return {
      ok: true,
      notice: sent ? "admin.testMailSent" : "admin.testMailNotSent",
      params: { email },
    };
  } catch (error) {
    return failure(error, "admin.testMail.failed");
  }
}
