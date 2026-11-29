"use server";

import { logEntryInputSchema, updateLogEntryInputSchema } from "@mtm/domain/validation";
import {
  createLogEntry as createStoredLogEntry,
  currentBusinessDay,
  updateLogEntry as updateStoredLogEntry,
} from "@mtm/services";
import { isFormAnswer, managerForAction } from "@/lib/session";
import {
  type FormState,
  OK,
  afterCreate,
  failure,
  formRefusal,
  revalidateEverything,
} from "@/lib/form-action";
import { text } from "@/lib/form-fields";

/**
 * Server actions for the logbook: writing a note down, and correcting one.
 *
 * Only a manager writes: a note is the account of somebody who was there. A
 * partner reads the logbook as they read the journal. Neither action carries
 * a mutation id — a note moves no money, and a note saved twice is two notes
 * the manager can see, not a figure counted twice.
 */

function readNote(formData: FormData) {
  return {
    day: text(formData, "day"),
    kind: text(formData, "kind"),
    text: text(formData, "text"),
    motorcycleId: text(formData, "motorcycleId"),
    driverId: text(formData, "driverId"),
  };
}

/**
 * Writes a note and opens its page, where the photographs are added.
 *
 * The redirect is thrown outside the `try`: it is the router's to follow, and
 * `RecordForm` lets it through as a navigation rather than a failure.
 */
export async function saveLogEntry(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = logEntryInputSchema.safeParse(readNote(formData));
  if (!parsed.success) return formRefusal(parsed.error);

  let written: { readonly id: string };
  try {
    written = await createStoredLogEntry(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "logbook.save.failed");
  }
  // The note shows on the day, the motorcycle and the driver it names.
  revalidateEverything();
  return afterCreate("logEntry", written);
}

/** Corrects a note, with the reason every master-data change carries. */
export async function correctLogEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = updateLogEntryInputSchema.safeParse({
    id: text(formData, "id"),
    ...readNote(formData),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await updateStoredLogEntry(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "logbook.correct.failed");
  }
  revalidateEverything();
  return OK;
}
