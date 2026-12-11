"use server";

import {
  correctStandDown,
  correctSuspension,
  currentBusinessDay,
  declareStandDown,
  declareSuspension,
  endSuspension,
  returnToService,
  setWorkingWeek,
  voidStandDown,
  voidSuspension,
} from "@mtm/services";
import {
  correctStandDownInputSchema,
  correctSuspensionInputSchema,
  endPeriodInputSchema,
  returnToServiceInputSchema,
  standDownInputSchema,
  suspensionInputSchema,
  workingWeekInputSchema,
} from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
import {
  type FormState,
  OK,
  failure,
  formRefusal,
  redirectIfFromSetup,
  revalidateEverything,
  voidEntry,
} from "@/lib/form-action";
import { checked, text } from "@/lib/form-fields";

/**
 * Server actions for what lasts, declared from a day: a motorcycle off the road and back, a driver suspended and
 * back on duty, the fleet's week. All of them are a manager's, and each is
 * master data — corrected in place with a reason, voided when declared by
 * mistake, reverted from its trail.
 *
 * What a declaration leads to is proposed on its form, ticked by default, and
 * sent as a field: the task an immobilisation opens, the task a return to
 * service marks done. Unticked, nothing follows.
 */

/** A period's own days, reason and note, as the stand-down forms name them. */
function standDownFields(formData: FormData) {
  return {
    startsOn: text(formData, "startsOn"),
    endsOn: text(formData, "endsOn"),
    reason: text(formData, "reason"),
    notes: text(formData, "notes"),
  };
}

/**
 * Declares a motorcycle off the road from a day — with the task that follows
 * it up, titled on the form, when its box was left ticked.
 */
export async function declareStandDownEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = standDownInputSchema.safeParse({
    motorcycleId: text(formData, "motorcycleId"),
    ...standDownFields(formData),
    taskTitle: checked(formData, "openTask") ? text(formData, "taskTitle") : null,
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await declareStandDown(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.standDown.declare.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * A motorcycle back on the road from the day it rode again: its
 * immobilisation ends the day before, and its task is marked done with it
 * when that box was left ticked — one transaction.
 */
export async function returnToServiceEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = returnToServiceInputSchema.safeParse({
    id: text(formData, "id"),
    backOn: text(formData, "backOn"),
    completeTask: checked(formData, "completeTask"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await returnToService(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.standDown.return.failed");
  }
  revalidateEverything();
  return OK;
}

/** Corrects an immobilisation's days, reason and note, and says why. */
export async function correctStandDownEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = correctStandDownInputSchema.safeParse({
    id: text(formData, "id"),
    ...standDownFields(formData),
    changeReason: text(formData, "changeReason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await correctStandDown(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.standDown.correct.failed");
  }
  revalidateEverything();
  return OK;
}

export const voidStandDownEntry = voidEntry(
  "fleet.standDown.void.failed",
  managerForAction,
  (input, user) => voidStandDown(input, user),
);

/** A suspension's own days and note, as its forms name them. */
function suspensionFields(formData: FormData) {
  return {
    startsOn: text(formData, "startsOn"),
    endsOn: text(formData, "endsOn"),
    notes: text(formData, "notes"),
  };
}

/** Keeps a driver off duty from a day: their motorcycle has nobody on duty meanwhile. */
export async function declareSuspensionEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = suspensionInputSchema.safeParse({
    driverId: text(formData, "driverId"),
    ...suspensionFields(formData),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await declareSuspension(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "drivers.suspension.declare.failed");
  }
  revalidateEverything();
  return OK;
}

/** Lifts a suspension: its last day, a fact that asks no reason. */
export async function endSuspensionEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = endPeriodInputSchema.safeParse({
    id: text(formData, "id"),
    endsOn: text(formData, "endsOn"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await endSuspension(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "drivers.suspension.end.failed");
  }
  revalidateEverything();
  return OK;
}

/** Corrects a suspension's days and note, and says why. */
export async function correctSuspensionEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = correctSuspensionInputSchema.safeParse({
    id: text(formData, "id"),
    ...suspensionFields(formData),
    changeReason: text(formData, "changeReason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await correctSuspension(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "drivers.suspension.correct.failed");
  }
  revalidateEverything();
  return OK;
}

export const voidSuspensionEntry = voidEntry(
  "drivers.suspension.void.failed",
  managerForAction,
  (input, user) => voidSuspension(input, user),
);

/** Sets the fleet's week from a day — one kind per weekday — and says why. */
export async function saveWorkingWeek(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = workingWeekInputSchema.safeParse({
    startsOn: text(formData, "startsOn"),
    monday: text(formData, "monday"),
    tuesday: text(formData, "tuesday"),
    wednesday: text(formData, "wednesday"),
    thursday: text(formData, "thursday"),
    friday: text(formData, "friday"),
    saturday: text(formData, "saturday"),
    sunday: text(formData, "sunday"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await setWorkingWeek(parsed.data, user);
  } catch (error) {
    return failure(error, "operation.workingWeek.save.failed");
  }
  revalidateEverything();
  redirectIfFromSetup(formData);
  return OK;
}
