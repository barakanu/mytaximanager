"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { idInputSchema, invitationSchema, invitedAccountSchema } from "@mtm/domain/validation";
import {
  acceptInvitation,
  acceptInvitationWithNewAccount,
  createInvitation,
  revokeInvitation,
} from "@mtm/services";
import { clientAddressOf } from "@/lib/client-address";
import { type FormState, OK, failure, formRefusal, revalidateEverything } from "@/lib/form-action";
import { raw, text } from "@/lib/form-fields";
import { invitationHref } from "@/lib/routes";
import {
  isFormAnswer,
  managerForAction,
  openSession,
  switchActiveFleet,
  userForAction,
} from "@/lib/session";

/**
 * Invitations: a manager makes a link and revokes one; whoever opens it joins
 * with the account they have, or opens one of their own.
 */

function origin(): string {
  const base = process.env.APP_URL ?? "";
  let end = base.length;
  while (end > 0 && base.charAt(end - 1) === "/") end -= 1;
  return base.slice(0, end);
}

/** Makes a link offering a role. The link is handed back once; only its digest is kept. */
export async function createFleetInvitation(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = invitationSchema.safeParse({ role: text(formData, "role") });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    const issued = await createInvitation(actor, parsed.data.role);
    revalidateEverything();
    // The link travels back once, in the answer's arguments: it is not stored.
    return {
      ok: true,
      params: {
        link: `${origin()}${invitationHref(issued.token)}`,
        expiresAt: issued.expiresAt.toISOString(),
      },
    };
  } catch (error) {
    return failure(error, "invitations.create.failed");
  }
}

/** Closes a link nobody used yet. */
export async function revokeFleetInvitation(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    await revokeInvitation(actor, parsed.data.id);
  } catch (error) {
    return failure(error, "invitations.revoke.failed");
  }
  revalidateEverything();
  return OK;
}

/** Joins the fleet with the account already signed in, and opens it. */
export async function joinWithInvitation(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const token = text(formData, "token");
  if (!token) return { errorKey: "invitations.linkInvalid" };
  try {
    const { fleetId } = await acceptInvitation(token, user.id);
    await switchActiveFleet(fleetId);
  } catch (error) {
    return failure(error, "invitations.accept.failed");
  }
  revalidateEverything();
  redirect("/");
}

/** Opens the invitee's own account, seats it, and signs them in. */
export async function joinWithNewAccount(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = invitedAccountSchema.safeParse({
    token: text(formData, "token"),
    name: text(formData, "name"),
    username: text(formData, "username"),
    email: text(formData, "email"),
    password: raw(formData, "password"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    const { userId, fleetId } = await acceptInvitationWithNewAccount(
      parsed.data.token,
      parsed.data,
    );
    const requestHeaders = await headers();
    await openSession(userId, {
      userAgent: requestHeaders.get("user-agent"),
      fleetId,
      connection: { kind: "SIGN_IN", ipAddress: clientAddressOf(requestHeaders) },
    });
  } catch (error) {
    return failure(error, "invitations.join.failed");
  }
  redirect("/");
}
