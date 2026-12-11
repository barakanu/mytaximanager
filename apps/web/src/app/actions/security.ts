"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  accountNeedsMfaEnrollment,
  changePassword as changeStoredPassword,
  clearPin,
  closeAllSessions,
  forgetDevice,
  forgetTrustedDeviceById,
  listTrustedDevices,
  removeTotpCredential,
  removeWebAuthnCredential,
  revokeDeviceSession,
  setPin,
} from "@mtm/services";
import {
  idInputSchema,
  passkeyRemoveSchema,
  passwordChangeSchema,
  pinSetupSchema,
  totpRemoveSchema,
} from "@mtm/domain/validation";
import { closeSession, isFormAnswer, userForAction } from "@/lib/session";
import { clearDeviceToken, readDeviceToken, writeDeviceToken } from "@/lib/device";
import { type FormState, OK, failure, formRefusal, revalidateEverything } from "@/lib/form-action";
import { raw, text } from "@/lib/form-fields";
import { requireRecentPassword } from "@/lib/reauth";
import { enrollMfaHref } from "@/lib/routes";

/**
 * Server actions for what opens one's own account and where it is open: the
 * password, the unlock code, the devices trusted with it, and the sessions on
 * other devices — the security screen's acts, each on the session's own
 * account and never on another's.
 */

export async function updatePassword(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = passwordChangeSchema.safeParse({
    current: raw(formData, "current"),
    next: raw(formData, "next"),
    confirmation: raw(formData, "confirmation"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await changeStoredPassword(user, parsed.data.current, parsed.data.next);
  } catch (error) {
    return failure(error, "settings.password.change.failed");
  }

  // The password is changed: from here the sign-in page follows whatever
  // happens to this browser's cookies, since the new password is the only way
  // back in. A failure tidying them is logged, never shown as a refusal of a
  // change that was made — retrying it with the old password would only fail.
  // Changing the password clears the unlock code with it, so the device
  // cookie now points at a marker that no longer exists.
  try {
    await closeSession();
    await clearDeviceToken();
  } catch (error) {
    failure(error, "settings.password.change.cookies.failed");
  }
  redirect("/sign-in?notice=passwordChanged");
}

/**
 * Sets the unlock code and trusts this browser.
 *
 * A step-up is required: this is exactly the moment at which a borrowed,
 * already-unlocked phone would be used to create a lasting way back into
 * someone else's books.
 */
export async function setUnlockCode(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = pinSetupSchema.safeParse({
    pin: raw(formData, "pin"),
    confirmation: raw(formData, "confirmation"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(user, formData);
  if (unconfirmed) return unconfirmed;

  try {
    const { deviceToken } = await setPin(
      user,
      parsed.data.pin,
      (await headers()).get("user-agent"),
    );
    await writeDeviceToken(deviceToken);
  } catch (error) {
    return failure(error, "settings.pin.set.failed");
  }
  revalidateEverything();
  return OK;
}

export async function removeUnlockCode(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const unconfirmed = await requireRecentPassword(user, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await clearPin(user);
    await clearDeviceToken();
  } catch (error) {
    return failure(error, "settings.pin.clear.failed");
  }
  revalidateEverything();
  return OK;
}

/** Sends this browser back to the password without touching the code itself. */
export async function forgetTrustedDevice(
  _previous: FormState,
  _formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;

  try {
    const token = await readDeviceToken();
    if (token) await forgetDevice(token, user);
    await clearDeviceToken();
  } catch (error) {
    return failure(error, "settings.device.forget.failed");
  }
  revalidateEverything();
  return OK;
}

/** Sends one listed trusted device back to the password (any of the holder's). */
export async function forgetListedTrustedDevice(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    const thisToken = await readDeviceToken();
    const devices = await listTrustedDevices(user, thisToken);
    const target = devices.find((device) => device.id === parsed.data.id);
    await forgetTrustedDeviceById(user, parsed.data.id);
    if (target?.isThisDevice) await clearDeviceToken();
  } catch (error) {
    return failure(error, "settings.device.forget.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Closes every session this account has, this one included, and the device
 * markers with them.
 *
 * Until the sessions are closed nothing has happened, and a refusal is said on
 * the form: "signed out everywhere" would otherwise be announced on the
 * sign-in page for sessions still open. Once they are, what remains is this
 * browser's cookies — a failure there is logged, and the sign-in page follows
 * anyway, since the session they held no longer exists.
 */
export async function signOutEverywhere(
  _previous: FormState,
  _formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;

  try {
    await closeAllSessions(user);
  } catch (error) {
    return failure(error, "settings.signOutEverywhere.failed");
  }
  try {
    await closeSession();
    // The device markers went with the sessions; the cookie holding this one is
    // now meaningless and would only produce an unlock screen that cannot work.
    await clearDeviceToken();
  } catch (error) {
    failure(error, "settings.signOutEverywhere.cookies.failed");
  }
  redirect("/sign-in?notice=everywhere");
}

/** Closes one session open on another device. */
export async function revokeSession(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await revokeDeviceSession(user, parsed.data.id);
  } catch (error) {
    return failure(error, "settings.session.revoke.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Removes one of the holder's passkeys after a step-up.
 *
 * When the account must hold a second factor and no other remains, the service
 * refuses and the account stays as it is.
 */
export async function removePasskey(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = passkeyRemoveSchema.safeParse({
    id: text(formData, "id"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(user, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await removeWebAuthnCredential(user, parsed.data.id);
  } catch (error) {
    return failure(error, "settings.passkey.remove.failed");
  }

  if (await accountNeedsMfaEnrollment(user.id)) {
    revalidateEverything();
    redirect(enrollMfaHref());
  }
  revalidateEverything();
  return OK;
}

/** Removes the holder's TOTP after a step-up. */
export async function removeTotp(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = totpRemoveSchema.safeParse({});
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(user, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await removeTotpCredential(user);
  } catch (error) {
    return failure(error, "auth.totp.removeFailed");
  }

  if (await accountNeedsMfaEnrollment(user.id)) {
    revalidateEverything();
    redirect(enrollMfaHref());
  }
  revalidateEverything();
  return OK;
}
