"use server";

import { redirect } from "next/navigation";
import { fleetChoiceSchema, fleetProfileSchema } from "@mtm/domain/validation";
import { openAnotherFleet, updateFleetProfile } from "@mtm/services";
import { type FormState, OK, failure, formRefusal, revalidateEverything } from "@/lib/form-action";
import { text } from "@/lib/form-fields";
import { isFormAnswer, managerForAction, switchActiveFleet } from "@/lib/session";

/** The fleet's own name and the telephone the platform reaches it on. */
export async function saveFleetProfile(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = fleetProfileSchema.safeParse({
    name: text(formData, "name"),
    contactPhone: text(formData, "contactPhone"),
    billingAddress: text(formData, "billingAddress"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    await updateFleetProfile(actor, parsed.data);
  } catch (error) {
    return failure(error, "settings.fleetProfile.update.failed");
  }
  revalidateEverything();
  const from = text(formData, "from");
  if (from === "setup") redirect("/settings/setup");
  if (from === "billing") redirect("/billing");
  return OK;
}

/** A second business, with books and a trial of its own, opened and entered. */
export async function openFleet(_previous: FormState, formData: FormData): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = fleetChoiceSchema.safeParse({
    fleetName: text(formData, "fleetName"),
    timeZone: text(formData, "timeZone"),
    currencyCode: text(formData, "currencyCode"),
    contactPhone: text(formData, "contactPhone"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    const { fleetId } = await openAnotherFleet(actor, parsed.data);
    await switchActiveFleet(fleetId);
  } catch (error) {
    return failure(error, "settings.fleets.open.failed");
  }
  revalidateEverything();
  redirect("/settings/setup");
}
