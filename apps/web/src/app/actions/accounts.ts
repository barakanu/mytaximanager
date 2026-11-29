"use server";

import { LOCALES } from "@mtm/platform/i18n";
import {
  createAccount,
  deactivateAccount,
  grantMembership,
  eraseAccountPersonalData,
  fleetSettings,
  reactivateAccount,
  resetAccountPassword,
  updateAccountProfile,
} from "@mtm/services";
import {
  accountInputSchema,
  membershipGrantSchema,
  erasureInputSchema,
  idInputSchema,
  managedProfileInputSchema,
} from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
import { requireRecentPassword } from "@/lib/reauth";
import {
  type FormState,
  OK,
  type TemporaryPasswordState,
  afterCreate,
  failure,
  formRefusal,
  revalidateEverything,
} from "@/lib/form-action";
import { checked, raw, text } from "@/lib/form-fields";

/**
 * Server actions for the other accounts a manager keeps: opening one, putting
 * one out of service and back, a temporary password, a corrected profile, and
 * the erasure of a person's data. All of them are a manager's, and none of
 * them may be turned on one's own account — that is the account pages'.
 */

const accountInput = accountInputSchema(LOCALES);

/** Refused when a manager names their own account where another's is meant. */
const NOT_ONE_S_OWN: FormState = { errorKey: "errors.NOT_AUTHORISED" };

/**
 * Opens an account. It may be a manager's, and an account cannot be un-opened,
 * so the password is asked again.
 */
export async function openAccount(_previous: FormState, formData: FormData): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = accountInput.safeParse({
    name: text(formData, "name"),
    role: text(formData, "role") ?? "PARTNER",
    username: text(formData, "username"),
    email: text(formData, "email"),
    password: raw(formData, "password"),
    // None chosen: the fleet's default language, a setting.
    locale: text(formData, "locale") ?? (await fleetSettings()).defaultLocale,
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(actor, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await createAccount(parsed.data, actor);
  } catch (error) {
    return failure(error, "accounts.open.failed");
  }
  revalidateEverything();
  return afterCreate("account");
}

/**
 * Seats an account that already exists. Their password is not replaced.
 */
export async function grantFleetMembership(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = membershipGrantSchema.safeParse({
    identifier: text(formData, "identifier"),
    role: text(formData, "role") ?? "PARTNER",
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(actor, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await grantMembership(parsed.data, actor);
  } catch (error) {
    return failure(error, "accounts.grant.failed");
  }
  revalidateEverything();
  return afterCreate("account");
}

/**
 * Puts a deactivated account back in service.
 *
 * It does not ask for the password again, unlike its neighbours here:
 * `deactivateManagedAccount` undoes it, so nothing is spent that cannot be
 * recovered.
 */
export async function restoreAccount(_previous: FormState, formData: FormData): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await reactivateAccount(parsed.data.id, actor);
  } catch (error) {
    return failure(error, "accounts.restore.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Puts an account out of service. Refusals here are worth reading — "the last
 * active manager cannot be deactivated" is advice, not a crash — so this
 * reports rather than throws. An unlocked phone must not withdraw a co-manager,
 * so the password (or a recent step-up) is asked again first.
 */
export async function deactivateManagedAccount(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);
  if (parsed.data.id === actor.id) return NOT_ONE_S_OWN;
  const unconfirmed = await requireRecentPassword(actor, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await deactivateAccount(parsed.data.id, actor);
  } catch (error) {
    return failure(error, "accounts.deactivate.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Gives another account a temporary password.
 *
 * The answer carries the password itself, because the manager has to read it
 * out or write it down; nothing else keeps it. It is not logged, and the page
 * that renders it does not store it. A password read out to someone cannot be
 * recalled, so the password is asked again first: an unlocked phone must not
 * be able to hand out another account.
 */
export async function resetManagedAccountPassword(
  _previous: TemporaryPasswordState,
  formData: FormData,
): Promise<TemporaryPasswordState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);
  if (parsed.data.id === actor.id) return { errorKey: "settings.resetOwnPassword" };
  const unconfirmed = await requireRecentPassword(actor, formData);
  if (unconfirmed) return unconfirmed;

  let temporaryPassword: string;
  try {
    ({ temporaryPassword } = await resetAccountPassword(parsed.data.id, actor));
  } catch (error) {
    return failure(error, "accounts.password.reset.failed");
  }
  revalidateEverything();
  return { ok: true, temporaryPassword };
}

/**
 * Erases a person's data. Irreversible: the acknowledgement is part of the
 * input, not only a submit button held shut, and the password is asked again.
 */
export async function eraseManagedAccountPersonalData(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = erasureInputSchema.safeParse({
    id: text(formData, "id"),
    acknowledged: checked(formData, "acknowledged"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  if (parsed.data.id === actor.id) return NOT_ONE_S_OWN;
  const unconfirmed = await requireRecentPassword(actor, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await eraseAccountPersonalData(parsed.data.id, actor);
  } catch (error) {
    return failure(error, "accounts.erase.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Corrects another account's name, identifier and role.
 *
 * Not one's own: that is the profile card. Handing another person's sign-in
 * identifier to a borrowed phone is not something a session alone should do,
 * so the password is asked again.
 */
export async function updateManagedProfile(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const account = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!account.success) return formRefusal(account.error);
  if (account.data.id === actor.id) return NOT_ONE_S_OWN;
  const parsed = managedProfileInputSchema.safeParse({
    name: text(formData, "name"),
    username: text(formData, "username"),
    email: text(formData, "email"),
    role: text(formData, "role"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(actor, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await updateAccountProfile(account.data.id, parsed.data, actor);
  } catch (error) {
    return failure(error, "accounts.profile.update.failed");
  }
  revalidateEverything();
  return OK;
}
