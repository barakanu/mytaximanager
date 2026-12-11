"use server";

import { redirect } from "next/navigation";

import { LOCALES } from "@mtm/platform/i18n";
import { setLocalePreference, setWeeklyDigest, updateAccountProfile } from "@mtm/services";
import {
  localeChoiceSchema,
  managedProfileInputSchema,
  profileInputSchema,
} from "@mtm/domain/validation";
import { writeLocaleCookie } from "@/i18n/cookie";
import { isFormAnswer, managerForAction, switchActiveFleet, userForAction } from "@/lib/session";
import { type FormState, OK, failure, formRefusal, revalidateEverything } from "@/lib/form-action";
import { checked, text } from "@/lib/form-fields";
import { changesSignInIdentifier, requireRecentPassword } from "@/lib/reauth";

/**
 * Server actions for one's own account as others see it: the language, the
 * weekly digest, one's own name and identifier, and one's own role. What opens
 * the account — the password, the unlock code, the devices and sessions — is
 * `security.ts`.
 *
 * None of them takes an account's id: each acts on the session's own, so a
 * request cannot reach somebody else's.
 */

const localeChoice = localeChoiceSchema(LOCALES);

/**
 * Stores the reader's language on the account.
 *
 * The database is the source of truth for signed-in sessions (UI, email,
 * push). The cookie is updated in the same write so the sign-in page keeps
 * matching after the session ends.
 */
export async function updateLocale(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = localeChoice.safeParse({ locale: text(formData, "locale") });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await setLocalePreference(user, parsed.data.locale);
    await writeLocaleCookie(parsed.data.locale);
  } catch (error) {
    return failure(error, "settings.locale.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Turns the weekly digest off, or back on. The page re-renders with the
 * preference as stored: the checkbox shows what will actually happen on Monday.
 */
export async function updateWeeklyDigest(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;

  try {
    await setWeeklyDigest(user, !checked(formData, "digestOptOut"));
  } catch (error) {
    return failure(error, "settings.digest.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Corrects one's own name and sign-in identifier.
 *
 * The role is not read from this form. A partner posting one would otherwise
 * be able to grant it, and a manager changes theirs from the role form.
 *
 * A new handle or address asks for the password again (`changesSignInIdentifier`);
 * a corrected name does not.
 */
export async function updateOwnProfile(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = profileInputSchema.safeParse({
    name: text(formData, "name"),
    username: text(formData, "username"),
    email: text(formData, "email"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  if (changesSignInIdentifier(user, parsed.data)) {
    const unconfirmed = await requireRecentPassword(user, formData);
    if (unconfirmed) return unconfirmed;
  }

  try {
    await updateAccountProfile(user.id, parsed.data, user);
  } catch (error) {
    return failure(error, "settings.profile.update.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Points this session at another fleet the account holds a membership of.
 */
export async function switchFleet(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const fleetId = text(formData, "fleetId");
  if (!fleetId) return { fieldErrors: { fleetId: "common.requiredField" } };

  try {
    await switchActiveFleet(fleetId);
  } catch (error) {
    return failure(error, "settings.fleetsSwitch.failed");
  }
  revalidateEverything();
  // The other fleet's own home: its day for a manager, its overview otherwise.
  redirect("/");
}

/**
 * Changes one's own role.
 *
 * A role decides who may record the day's takings and who may close the books,
 * so it asks for the password again. The last active manager cannot step down.
 */
export async function updateOwnRole(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = managedProfileInputSchema.safeParse({
    name: user.name,
    username: user.username,
    email: user.email,
    role: text(formData, "role"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(user, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await updateAccountProfile(user.id, parsed.data, user);
  } catch (error) {
    return failure(error, "settings.role.update.failed");
  }
  revalidateEverything();
  return OK;
}
