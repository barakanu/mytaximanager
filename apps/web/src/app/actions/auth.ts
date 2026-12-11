"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  type CredentialRefused,
  accountNeedsMfaEnrollment,
  changePassword,
  forgetDevice,
  openMfaPending,
  mfaStepAfterPassword,
  signInWithPassword,
  unlockWithPin,
} from "@mtm/services";
import { toSupportedLocale } from "@mtm/platform/i18n";
import { writeLocaleCookie } from "@/i18n/cookie";
import { closeSession, openSession, requirePendingPasswordChange } from "@/lib/session";
import { clearDeviceToken, readDeviceToken } from "@/lib/device";
import { writeMfaPendingToken } from "@/lib/mfa-pending";
import { clientAddressOf } from "@/lib/client-address";
import { type FormState, failure, formRefusal } from "@/lib/form-action";
import { raw, text } from "@/lib/form-fields";
import { enrollMfaHref, mfaHref, safeInviteNext } from "@/lib/routes";
import { passwordChangeSchema, pinSchema, signInSchema } from "@mtm/domain/validation";

/**
 * Sign-in, the unlock code, the password a temporary one is replaced with,
 * and signing out.
 *
 * The decisions — throttle, verify, settle — are the services'. What stays
 * here is the framework's part: reading the request, setting cookies,
 * redirecting. Nobody is signed in yet, so no action here asks who is, except
 * the choice of a password, which needs the session that still owes one.
 */

export async function signIn(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = signInSchema.safeParse({
    identifier: formData.get("identifier"),
    password: formData.get("password"),
  });

  if (!parsed.success) return { errorKey: "auth.invalidCredentials" };

  const { identifier, password } = parsed.data;

  try {
    // One read of the request headers, not three: each call re-enters the
    // framework's async store for the same object.
    const requestHeaders = await headers();
    const outcome = await signInWithPassword(identifier, password, clientAddressOf(requestHeaders));
    if (!outcome.ok) {
      return {
        errorKey: outcome.messageKey,
        ...(outcome.params ? { params: outcome.params } : {}),
      };
    }

    await writeLocaleCookie(toSupportedLocale(outcome.locale));
    // Straight there rather than via "/": the session could reach nothing else.
    if (outcome.mustChangePassword) {
      await openSession(outcome.userId, {
        userAgent: requestHeaders.get("user-agent"),
        expectedPasswordHash: outcome.passwordHash,
        connection: {
          kind: "SIGN_IN",
          ipAddress: clientAddressOf(requestHeaders),
        },
      });
      redirect("/change-password");
    }
    const step = await mfaStepAfterPassword(outcome.userId);
    if (step === "assert") {
      // The account holds a passkey: it is asserted before any session opens.
      const pending = await openMfaPending(outcome.userId, outcome.passwordHash);
      await writeMfaPendingToken(pending.token, pending.expiresAt);
      redirect(mfaHref());
    }
    // A first passkey is enrolled under a gated session when the platform
    // requires one. Otherwise the password is the whole sign-in.
    await openSession(outcome.userId, {
      userAgent: requestHeaders.get("user-agent"),
      expectedPasswordHash: outcome.passwordHash,
      connection: {
        kind: "SIGN_IN",
        ipAddress: clientAddressOf(requestHeaders),
      },
    });
    if (step === "enroll") redirect(enrollMfaHref());
    redirect(safeInviteNext(text(formData, "next")) ?? "/");
  } catch (error) {
    // A password rotated between the verify and the cookie is refused by
    // `openSession` with the same sentence as a wrong password — not an
    // internal failure.
    return failure(error, "auth.signIn.failed");
  }
}

/**
 * Retires a temporary password.
 *
 * The temporary password is asked for again although it was typed a moment
 * ago: a session left open on this screen should not let whoever finds it
 * choose the account's password. Changing it closes every session, this one
 * included, and a fresh one is opened at once — the person has just proved the
 * old password and chosen the new, which is all signing in would ask of them.
 */
export async function chooseOwnPassword(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requirePendingPasswordChange();
  const parsed = passwordChangeSchema.safeParse({
    current: raw(formData, "current"),
    next: raw(formData, "next"),
    confirmation: raw(formData, "confirmation"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await changePassword(session, parsed.data.current, parsed.data.next);
  } catch (error) {
    return failure(error, "auth.choosePassword.failed");
  }

  // The password is chosen, and every session closed with the temporary one.
  // What follows is this browser's to tidy, and a failure there must not read
  // as a refusal of the change: the temporary password no longer works, so a
  // second attempt would only be refused. It is logged, and the new password
  // opens the door from the sign-in page instead.
  try {
    // Cookie refresh only — the holder already signed in; not a new connection.
    await openSession(session.id, { userAgent: (await headers()).get("user-agent") });
    // Any unlock code went with the reset; a marker left in this browser would
    // only offer an unlock screen that cannot work.
    await clearDeviceToken();
  } catch (error) {
    failure(error, "auth.choosePassword.session.failed");
    redirect("/sign-in?notice=passwordChanged");
  }

  if (await accountNeedsMfaEnrollment(session.id)) {
    redirect(enrollMfaHref());
  }
  redirect("/");
}

/**
 * Unlocking with the short code.
 *
 * The device marker is read from its cookie rather than taken from the form:
 * the browser proves which account it is, and the person proves it is them.
 * Neither the account name nor the reason a code was refused ever comes back
 * here — that would tell whoever is holding the phone what they are holding.
 */
export async function unlock(_previous: FormState, formData: FormData): Promise<FormState> {
  const token = await readDeviceToken();
  const parsed = pinSchema.safeParse({ pin: formData.get("pin") });

  if (!token) {
    await clearDeviceToken();
    return { errorKey: "auth.pinIncorrect" };
  }
  if (!parsed.success) return { errorKey: "auth.pinIncorrect" };

  let refusal: CredentialRefused | null = null;
  try {
    // One read of the request headers, as in `signIn`: the address is what
    // caps how many code attempts a single caller may have verified.
    const requestHeaders = await headers();
    const ipAddress = clientAddressOf(requestHeaders);
    const outcome = await unlockWithPin(token, parsed.data.pin, ipAddress);
    if (outcome.ok) {
      if (outcome.needsMfa) {
        // The PIN matched but this browser's MFA stamp is stale: assert before
        // a session opens. The device cookie stays — MFA success refreshes it.
        const pending = await openMfaPending(outcome.userId, outcome.passwordHash);
        await writeMfaPendingToken(pending.token, pending.expiresAt);
        redirect(mfaHref());
      }
      await openSession(outcome.userId, {
        userAgent: requestHeaders.get("user-agent"),
        expectedPinHash: outcome.pinHash,
        connection: { kind: "UNLOCK", ipAddress },
      });
    } else {
      refusal = outcome;
    }
  } catch (error) {
    // A code rotated between the comparison and the cookie is refused by
    // `openSession` with the same sentence as a wrong code.
    return failure(error, "auth.unlock.failed");
  }

  if (refusal?.forgotten) {
    // The device is back on the password. Said on the password form, which is
    // now the way in, rather than on a code form that answers nothing: the
    // sign-in page reads `notice` off a closed list (`./notice.ts`).
    await clearDeviceToken();
    redirect("/sign-in?password=1&notice=pinLockedOut");
  }
  if (refusal) {
    return { errorKey: refusal.messageKey, ...(refusal.params ? { params: refusal.params } : {}) };
  }
  redirect("/");
}

/**
 * Sends this browser back to the password, from the unlock screen.
 *
 * Nobody has signed in on the unlock screen: the browser holding the marker
 * forgets it, and the trail records no actor. (`forgetTrustedDevice` is the
 * same act from the security settings, by someone signed in.)
 */
export async function forgetDeviceFromSignIn(
  _previous: FormState,
  _formData: FormData,
): Promise<FormState> {
  try {
    const token = await readDeviceToken();
    if (token) await forgetDevice(token, null);
    await clearDeviceToken();
  } catch (error) {
    return failure(error, "auth.forgetDevice.failed");
  }
  redirect("/sign-in?password=1");
}

/**
 * Signs out.
 *
 * The device marker stays. A manager who signs out at the end of the day
 * expects to unlock with four digits in the morning — that is what the code is
 * for. "Sign out everywhere", a password change and a wrong code eight times
 * over each remove it.
 */
export async function signOut(): Promise<void> {
  try {
    await closeSession();
  } catch (error) {
    // Logged; the sign-in page follows regardless, which is all signing out
    // promises this browser.
    failure(error, "auth.signOut.failed");
  }
  redirect("/sign-in?notice=signedOut");
}
