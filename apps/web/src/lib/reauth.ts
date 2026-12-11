import "server-only";

import { confirmPassword, isRecentlyReauthenticated } from "@mtm/services";
import { type FormState, failure } from "@/lib/form-action";
import { raw } from "@/lib/form-fields";
import type { SignedInUser } from "@/lib/session";

const REAUTH_FIELD = "currentPassword";

/**
 * The password, asked for again before an act that cannot be undone.
 *
 * Every such act calls this after its input is valid and before the service
 * runs; each call site says which act it is guarding. The rule is written that
 * way round on purpose — a list of callers kept by hand here is a list that
 * goes stale, and this one had. The form carries a `currentPassword` field
 * (`ReauthField`); a password typed there is checked under the throttle and
 * opens a five-minute window on this session, and while that window is open
 * the field may be left out.
 *
 * `null` means go ahead. Anything else is the answer to return: the refusal is
 * a field error on the password field, with its arguments in `params` (the
 * minutes to wait, for a throttled check), so the form shows it there and only
 * there.
 */
export async function requireRecentPassword(
  user: SignedInUser,
  formData: FormData,
): Promise<FormState | null> {
  const password = raw(formData, REAUTH_FIELD);
  if (password !== "") {
    let answer: Pick<FormState, "errorKey" | "params">;
    try {
      const confirmed = await confirmPassword(user, user.sessionId, password);
      if (confirmed.ok) return null;
      answer = {
        errorKey: confirmed.messageKey,
        ...(confirmed.params ? { params: confirmed.params } : {}),
      };
    } catch (error) {
      // A session closed while the password was checked, or a fault: said on
      // the same field, where the person is looking.
      answer = failure(error, "auth.reauth.failed");
    }
    return {
      fieldErrors: { [REAUTH_FIELD]: answer.errorKey ?? "errors.INTERNAL" },
      ...(answer.params ? { params: answer.params } : {}),
    };
  }
  if (isRecentlyReauthenticated(user.reauthenticatedAt)) return null;
  return { fieldErrors: { [REAUTH_FIELD]: "auth.reauthRequired" } };
}

/**
 * Whether a profile edit changes how the account signs in.
 *
 * The handle and the address are the credential's first half: renaming them
 * from a borrowed phone or a stolen cookie locks the holder out ("invalid
 * credentials" for the name they know) and has no self-service way back, so
 * that edit asks for the password again. A name alone does not.
 */
export function changesSignInIdentifier(
  current: Pick<SignedInUser, "username" | "email">,
  next: { username?: string | null | undefined; email?: string | null | undefined },
): boolean {
  const normal = (value: string | null | undefined) => value?.trim().toLowerCase() || null;
  return (
    normal(next.username) !== normal(current.username) ||
    normal(next.email) !== normal(current.email)
  );
}
