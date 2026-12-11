"use server";

import { LOCALES } from "@mtm/platform/i18n";
import {
  type FleetSettingsChange,
  closePeriod,
  updateFleetSettings,
  updateOperatingDefaults,
  updateOperatingStructure,
} from "@mtm/services";
import {
  alertWindowsSchema,
  languageAndMailSchema,
  operatingDefaultsSchema,
  operatingStructureSchema,
  periodClosingInputSchema,
  reminderTimesSchema,
  reportThresholdsSchema,
} from "@mtm/domain/validation";
import type { z } from "zod";
import { isFormAnswer, managerForAction } from "@/lib/session";
import { requireRecentPassword } from "@/lib/reauth";
import {
  type FormState,
  OK,
  failure,
  formRefusal,
  redirectIfFromSetup,
  revalidateEverything,
} from "@/lib/form-action";
import { amounts, checked, integer, text } from "@/lib/form-fields";

/**
 * Server actions for the operation itself: the figures a new motorcycle
 * inherits, its time zone, currency and peg, what a manager tunes (the
 * reminders, the alert windows, the report thresholds, the language and the
 * mail sender), and the closing of a period. All are a manager's, and every
 * change but a closing says why.
 */

export async function saveOperatingDefaults(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const money = await amounts(formData, {
    defaultDailyTarget: "operating",
    defaultMaintenanceShare: "operating",
  });
  if ("refusal" in money) return money.refusal;
  const parsed = operatingDefaultsSchema.safeParse({
    ...money.values,
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await updateOperatingDefaults(parsed.data, actor);
  } catch (error) {
    return failure(error, "settings.defaults.save.failed");
  }
  revalidateEverything();
  redirectIfFromSetup(formData);
  return OK;
}

/**
 * Closes the books through a day.
 *
 * Final by design: the database refuses to reopen a closed period. The form
 * shows what is being closed and asks for a confirmation and the password
 * before it is sent; the confirmation is part of the input, and the password
 * is checked once the input is valid (`requireRecentPassword`).
 */
export async function closeBooks(_previous: FormState, formData: FormData): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = periodClosingInputSchema.safeParse({
    through: text(formData, "through"),
    note: text(formData, "note"),
    acknowledged: checked(formData, "acknowledged"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(actor, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await closePeriod(parsed.data.through, actor, parsed.data.note);
  } catch (error) {
    return failure(error, "settings.closing.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * The fleet's time zone, currency and peg. A zone or a currency the books
 * already hold amounts in is refused by the writer, on its field; the form
 * sends them along unchanged when it shows them locked. Each change moves how
 * every figure is read or entered, so the password is asked again
 * (`requireRecentPassword`), once the input is valid.
 */
export async function saveOperatingStructure(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const pegged = checked(formData, "pegged");
  const parsed = operatingStructureSchema.safeParse({
    timeZone: text(formData, "timeZone"),
    currencyCode: text(formData, "currencyCode"),
    minorUnitExponent: integer(formData, "minorUnitExponent"),
    pegged,
    foreignCurrencyCode: pegged ? text(formData, "foreignCurrencyCode") : null,
    foreignMinorUnitExponent: pegged ? integer(formData, "foreignMinorUnitExponent") : null,
    pegRate: pegged ? text(formData, "pegRate") : null,
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(actor, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await updateOperatingStructure(parsed.data, actor);
  } catch (error) {
    return failure(error, "settings.structure.save.failed");
  }
  revalidateEverything();
  redirectIfFromSetup(formData);
  return OK;
}

/** One form of what a manager tunes: parsed by its own schema, written by the one writer. */
async function saveFleetSettings<Schema extends z.ZodType<FleetSettingsChange>>(
  schema: Schema,
  fields: Readonly<Record<string, unknown>>,
  event: string,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = schema.safeParse(fields);
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await updateFleetSettings(parsed.data, actor);
  } catch (error) {
    return failure(error, event);
  }
  revalidateEverything();
  return OK;
}

/** The three reminder hours, applied from tomorrow. */
export async function saveReminderTimes(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return saveFleetSettings(
    reminderTimesSchema,
    {
      missingRevenueRemindAt: text(formData, "missingRevenueRemindAt"),
      overdueDebtsRemindAt: text(formData, "overdueDebtsRemindAt"),
      fleetAttentionRemindAt: text(formData, "fleetAttentionRemindAt"),
      reason: text(formData, "reason"),
    },
    "settings.reminders.save.failed",
  );
}

/**
 * How far ahead papers, tasks and debts are flagged, how far back a day and an
 * ended immobilisation are still offered, and what every motorcycle carries.
 */
export async function saveAlertWindows(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return saveFleetSettings(
    alertWindowsSchema,
    {
      paperWarningDays: integer(formData, "paperWarningDays"),
      expectedPaperKinds: formData.getAll("expectedPaperKinds"),
      expectedDriverPaperKinds: formData.getAll("expectedDriverPaperKinds"),
      taskSoonDays: integer(formData, "taskSoonDays"),
      debtSoonDays: integer(formData, "debtSoonDays"),
      catchUpDays: integer(formData, "catchUpDays"),
      repairBillDays: integer(formData, "repairBillDays"),
      reason: text(formData, "reason"),
    },
    "settings.windows.save.failed",
  );
}

/** Where a report's figures change colour, and when takings ask twice. */
export async function saveReportThresholds(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return saveFleetSettings(
    reportThresholdsSchema,
    {
      targetMetRate: integer(formData, "targetMetRate"),
      completenessGoodFrom: integer(formData, "completenessGoodFrom"),
      completenessFairFrom: integer(formData, "completenessFairFrom"),
      completenessPoorFrom: integer(formData, "completenessPoorFrom"),
      paybackHorizonWeeks: integer(formData, "paybackHorizonWeeks"),
      confirmTakingsFromRate: integer(formData, "confirmTakingsFromRate"),
      reason: text(formData, "reason"),
    },
    "settings.thresholds.save.failed",
  );
}

const languageAndMail = languageAndMailSchema(LOCALES);

/** The default language, and the name mail goes out under. */
export async function saveLanguageAndMail(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return saveFleetSettings(
    languageAndMail,
    {
      defaultLocale: text(formData, "defaultLocale"),
      mailSenderName: text(formData, "mailSenderName"),
      reason: text(formData, "reason"),
    },
    "settings.languageAndMail.save.failed",
  );
}
