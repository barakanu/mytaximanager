import { z } from "zod";
import {
  FLEET_SETTING_BOUNDS,
  completenessBandBreaches,
  expectedPaperKindsOf,
  readTimeOfDay,
} from "../fleet-settings";
import { readRateInput } from "../money/peg";
import {
  type FixedRate,
  maintenanceShareBreaches,
  operatingStructureBreaches,
} from "../operating-terms";
import { PaperKind } from "../papers";
import { DriverPaperKind, expectedDriverPaperKindsOf } from "../driver-papers";
import {
  acknowledgement,
  addBreaches,
  dailyTargetAmount,
  day,
  longText,
  maintenanceShareAmount,
  shortText,
} from "./primitives";

/** What a manager changes about the operation itself, and about its history. */

/**
 * The two figures a new motorcycle inherits. They only apply to motorcycles
 * added later, so they change from a screen with nothing else to ask.
 */
export const operatingDefaultsSchema = z
  .object({
    defaultDailyTarget: dailyTargetAmount,
    defaultMaintenanceShare: maintenanceShareAmount,
    reason: shortText,
  })
  .superRefine((value, ctx) =>
    addBreaches(
      ctx,
      maintenanceShareBreaches({
        dailyTarget: value.defaultDailyTarget,
        maintenanceShare: value.defaultMaintenanceShare,
      }),
      { dailyTarget: "defaultDailyTarget", maintenanceShare: "defaultMaintenanceShare" },
    ),
  );

export type OperatingDefaultsInput = z.infer<typeof operatingDefaultsSchema>;

/**
 * The business's first day, from Settings. Whether it may move there — not
 * after a fact already recorded, not after today — is a question about the
 * books, which the writer answers.
 */
export const activityStartSchema = z.object({
  activityStartsOn: day,
  reason: shortText,
});
export type ActivityStartInput = z.infer<typeof activityStartSchema>;

/**
 * The fleet's time zone, its currency and its peg, from Settings.
 *
 * Each is checked where it was typed (`operatingStructureBreaches`). Whether
 * the currency may still change — it may not once any amount is recorded —
 * is a question about the books, which the writer answers; a peg is a rate
 * typed with its decimals, read into whole millionths here.
 */
export const operatingStructureSchema = z
  .object({
    timeZone: z
      .string({ message: "common.requiredField" })
      .trim()
      .min(1, "common.requiredField")
      .max(64, "validation.timeZoneUnknown"),
    currencyCode: z.string({ message: "common.requiredField" }).trim().toUpperCase(),
    minorUnitExponent: z.number({ message: "validation.minorUnitExponent" }),
    pegged: z.boolean(),
    foreignCurrencyCode: z.string().trim().toUpperCase().nullish(),
    foreignMinorUnitExponent: z.number({ message: "validation.minorUnitExponent" }).nullish(),
    pegRate: z.string().nullish(),
    reason: shortText,
  })
  .transform((value, ctx) => {
    let fixedRate: FixedRate | null = null;
    if (value.pegged) {
      const scaledRate = value.pegRate ? readRateInput(value.pegRate) : null;
      if (scaledRate === null) {
        ctx.addIssue({ code: "custom", path: ["pegRate"], message: "validation.pegRatePositive" });
      }
      fixedRate = {
        foreignCode: value.foreignCurrencyCode ?? "",
        foreignMinorUnitExponent: value.foreignMinorUnitExponent ?? 0,
        scaledRate: scaledRate ?? 1,
      };
    }
    const terms = {
      timeZone: value.timeZone,
      currency: { code: value.currencyCode, minorUnitExponent: value.minorUnitExponent },
      fixedRate,
    };
    addBreaches(ctx, operatingStructureBreaches(terms));
    return { ...terms, reason: value.reason };
  });

export type OperatingStructureInput = z.output<typeof operatingStructureSchema>;

/** A time of day typed in a time field, as minutes after midnight. */
const timeOfDay = z.string({ message: "validation.timeOfDay" }).transform((text, ctx) => {
  const minutes = readTimeOfDay(text);
  if (minutes === null) {
    ctx.addIssue({ code: "custom", message: "validation.timeOfDay" });
    return z.NEVER;
  }
  return minutes;
});

/** A whole number a setting may hold, within the bounds the database's CHECK holds it to. */
function bounded(bounds: { readonly min: number; readonly max: number }) {
  return z
    .number({ message: "validation.wholeNumber" })
    .int("validation.wholeNumber")
    .min(bounds.min, "validation.settingOutOfRange")
    .max(bounds.max, "validation.settingOutOfRange");
}

/**
 * The three hours the worker reminds at. A change applies from the next day
 * (`rescheduleReminders`): the form says so, and the writer dates it.
 */
export const reminderTimesSchema = z.object({
  missingRevenueRemindAt: timeOfDay,
  overdueDebtsRemindAt: timeOfDay,
  fleetAttentionRemindAt: timeOfDay,
  reason: shortText,
});

/**
 * How far ahead a paper, a task and a debt are flagged, how far back a day and
 * an ended immobilisation are still offered, and what every motorcycle carries.
 */
export const alertWindowsSchema = z.object({
  paperWarningDays: bounded(FLEET_SETTING_BOUNDS.paperWarningDays),
  expectedPaperKinds: z.array(z.enum(PaperKind)).transform(expectedPaperKindsOf),
  expectedDriverPaperKinds: z.array(z.enum(DriverPaperKind)).transform(expectedDriverPaperKindsOf),
  taskSoonDays: bounded(FLEET_SETTING_BOUNDS.taskSoonDays),
  debtSoonDays: bounded(FLEET_SETTING_BOUNDS.debtSoonDays),
  catchUpDays: bounded(FLEET_SETTING_BOUNDS.catchUpDays),
  repairBillDays: bounded(FLEET_SETTING_BOUNDS.repairBillDays),
  reason: shortText,
});

/** Where a report's figures turn from one colour to the next, and when takings ask twice. */
export const reportThresholdsSchema = z
  .object({
    targetMetRate: bounded(FLEET_SETTING_BOUNDS.targetMetRate),
    completenessGoodFrom: bounded(FLEET_SETTING_BOUNDS.completeness),
    completenessFairFrom: bounded(FLEET_SETTING_BOUNDS.completeness),
    completenessPoorFrom: bounded(FLEET_SETTING_BOUNDS.completeness),
    paybackHorizonWeeks: bounded(FLEET_SETTING_BOUNDS.paybackHorizonWeeks),
    confirmTakingsFromRate: bounded(FLEET_SETTING_BOUNDS.confirmTakingsFromRate),
    reason: shortText,
  })
  .superRefine((value, ctx) => addBreaches(ctx, completenessBandBreaches(value)));

/**
 * The name mail goes out under. Written into a header, so nothing that could
 * close the name or start another header — no angle bracket, no quote, no
 * line break — as the database's CHECK says too.
 */
const senderName = shortText
  .max(FLEET_SETTING_BOUNDS.mailSenderName.max, "validation.textTooLong")
  .refine((name) => !/[<>"\p{Cc}]/u.test(name), "validation.senderNameCharacters");

/**
 * The language a screen speaks to nobody signed in, and the one a new account
 * starts in; one the application ships, from the caller's list as for
 * `localeChoiceSchema`. And the name mail is sent under.
 */
export function languageAndMailSchema<const Locales extends readonly [string, ...string[]]>(
  locales: Locales,
) {
  return z.object({
    defaultLocale: z.enum(locales),
    mailSenderName: senderName,
    reason: shortText,
  });
}

/**
 * A closing, confirmed: nothing reopens a closed period, so the box that says
 * so is part of the input, not a courtesy of the form.
 */
export const periodClosingInputSchema = z.object({
  through: day,
  note: longText.nullish(),
  acknowledged: acknowledgement,
});

/** Restoring the live entity to one audit event's `before` snapshot. */
export const revertChangeInputSchema = z.object({
  auditEventId: z.uuid(),
  reason: shortText,
});
