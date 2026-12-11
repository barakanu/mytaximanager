"use server";

import {
  anonymizeDriver as anonymizeStoredDriver,
  currentBusinessDay,
  endAssignment as endStoredAssignment,
  upsertDriver,
} from "@mtm/services";
import {
  correctDriverInputSchema,
  endAssignmentInputSchema,
  erasureInputSchema,
  newDriverInputSchema,
} from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
import { requireRecentPassword } from "@/lib/reauth";
import {
  type FormState,
  OK,
  afterCreate,
  failure,
  formRefusal,
  redirectIfFromSetup,
  revalidateEverything,
} from "@/lib/form-action";
import { checked, every, text } from "@/lib/form-fields";

/**
 * Server actions for the drivers: adding and correcting one, the end of a
 * ride, and the erasure of a driver who has left. All of them are a manager's.
 */

/** A driver's own fields, as their two forms name them. */
function driverFields(formData: FormData) {
  return {
    name: text(formData, "name"),
    phone: text(formData, "phone"),
    status: text(formData, "status") ?? "ACTIVE",
    joinedOn: text(formData, "joinedOn"),
    leftOn: text(formData, "leftOn"),
    notes: text(formData, "notes"),
  };
}

/** Adds a driver, with the motorcycle they take from the day they join. */
export async function addDriver(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = newDriverInputSchema.safeParse({
    ...driverFields(formData),
    motorcycleId: text(formData, "motorcycleId"),
    hasLicence: checked(formData, "hasLicence"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  let written: { readonly id: string };
  try {
    written = await upsertDriver(
      {
        ...parsed.data,
        motorcycleId: parsed.data.motorcycleId ?? null,
      },
      user,
      await currentBusinessDay(),
    );
  } catch (error) {
    return failure(error, "driver.add.failed");
  }
  revalidateEverything();
  redirectIfFromSetup(formData);
  return afterCreate("driver", written);
}

/**
 * Corrects a driver, saying why. The motorcycle they ride changes through a
 * handover, never here. Marked as gone, they take with them what the form
 * proposed and the manager kept: the open tasks, closed when the box stayed
 * ticked, and each advance chosen to be written off — which asks for the
 * password again, as writing one off on its own page does.
 */
export async function correctDriver(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = correctDriverInputSchema.safeParse({
    ...driverFields(formData),
    id: text(formData, "id"),
    reason: text(formData, "reason"),
    closeTaskIds: checked(formData, "closeTasks") ? every(formData, "closeTaskId") : [],
    writeOffDebtIds: every(formData, "advanceId").filter(
      (debtId) => text(formData, `advance.${debtId}`) === "WRITE_OFF",
    ),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  if (parsed.data.writeOffDebtIds.length > 0) {
    const unconfirmed = await requireRecentPassword(user, formData);
    if (unconfirmed) return unconfirmed;
  }

  try {
    await upsertDriver(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "driver.correct.failed");
  }
  revalidateEverything();
  return OK;
}

export async function endAssignment(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = endAssignmentInputSchema.safeParse({
    id: text(formData, "id"),
    endsOn: text(formData, "endsOn"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await endStoredAssignment(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "driver.assignment.end.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Erases a driver's personal data. Irreversible, so the acknowledgement the
 * form asks for is part of the input — a disabled button is a courtesy, not a
 * guarantee — and the password is asked again: an unlocked phone left on a
 * counter must not be able to erase a driver.
 */
export async function anonymizeDriver(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = erasureInputSchema.safeParse({
    id: text(formData, "id"),
    acknowledged: checked(formData, "acknowledged"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(user, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await anonymizeStoredDriver(parsed.data.id, user, new Date());
  } catch (error) {
    return failure(error, "driver.anonymize.failed");
  }
  revalidateEverything();
  return OK;
}
