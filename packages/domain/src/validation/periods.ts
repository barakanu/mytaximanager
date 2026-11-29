import { z } from "zod";
import { DayKind, StandDownReason } from "../expectation";
import { maintenanceShareBreaches } from "../operating-terms";
import {
  addBreaches,
  dailyTargetAmount,
  day,
  longText,
  maintenanceShareAmount,
  shortText,
} from "./primitives";

/**
 * What lasts, declared from a day: a motorcycle
 * off the road, a driver suspended, the fleet's week, a motorcycle's terms.
 *
 * A correction's own why is `changeReason` here: a stand-down already has a
 * `reason`, the one it was declared for, and the two must not share a field.
 */

/** A last day never before the first: both are days of the period. */
const inOrder = (value: { startsOn: string; endsOn?: string | null | undefined }) =>
  !value.endsOn || value.endsOn >= value.startsOn;
const endBeforeStart = { message: "validation.endBeforeStart", path: ["endsOn"] };

/** "Other" is a reason once the note says what it was. */
const otherIsExplained = (value: { reason: StandDownReason; notes?: string | null | undefined }) =>
  value.reason !== StandDownReason.OTHER || Boolean(value.notes);
const otherNeedsNote = { message: "validation.otherNeedsNote", path: ["notes"] };

const standDownFields = {
  startsOn: day,
  endsOn: day.nullish(),
  reason: z.enum(StandDownReason),
  notes: longText.nullish(),
};

/**
 * A motorcycle declared off the road from a day, open while it has no last
 * day — with, when the manager left it ticked, the title of the task that
 * follows it up ("Réparer la moto 3"), opened with it and linked to it.
 */
export const standDownInputSchema = z
  .object({ motorcycleId: z.uuid(), ...standDownFields, taskTitle: shortText.nullish() })
  .refine(inOrder, endBeforeStart)
  .refine(otherIsExplained, otherNeedsNote);

export type StandDownInput = z.infer<typeof standDownInputSchema>;

/** A stand-down corrected in place: its days, reason and note, and why. It stays with its motorcycle. */
export const correctStandDownInputSchema = z
  .object({ id: z.uuid(), ...standDownFields, changeReason: shortText })
  .refine(inOrder, endBeforeStart)
  .refine(otherIsExplained, otherNeedsNote);

export type CorrectStandDownInput = z.infer<typeof correctStandDownInputSchema>;

/**
 * The end of a period that was running: its last day. A fact rather than a
 * correction, so it asks no reason — the motorcycle is back, the driver is
 * back on duty.
 */
export const endPeriodInputSchema = z.object({ id: z.uuid(), endsOn: day });

export type EndPeriodInput = z.infer<typeof endPeriodInputSchema>;

/**
 * A motorcycle back on the road: the first day it rode again, which ends its
 * stand-down the day before — or shows it never began, when that is its first
 * day — and whether the task that followed it up is done with it.
 */
export const returnToServiceInputSchema = z.object({
  id: z.uuid(),
  backOn: day,
  completeTask: z.boolean().default(false),
});

export type ReturnToServiceInput = z.infer<typeof returnToServiceInputSchema>;

const suspensionFields = { startsOn: day, endsOn: day.nullish(), notes: longText.nullish() };

/** A driver kept off duty from a day, open while it has no last day. */
export const suspensionInputSchema = z
  .object({ driverId: z.uuid(), ...suspensionFields })
  .refine(inOrder, endBeforeStart);

export type SuspensionInput = z.infer<typeof suspensionInputSchema>;

/** A suspension corrected in place, and why. It stays with its driver. */
export const correctSuspensionInputSchema = z
  .object({ id: z.uuid(), ...suspensionFields, changeReason: shortText })
  .refine(inOrder, endBeforeStart);

export type CorrectSuspensionInput = z.infer<typeof correctSuspensionInputSchema>;

const kind = z.enum(DayKind);

/**
 * The fleet's week from a day: one kind per weekday, and why it changes. A
 * week from a day that already starts one corrects that week in place.
 */
export const workingWeekInputSchema = z.object({
  startsOn: day,
  monday: kind,
  tuesday: kind,
  wednesday: kind,
  thursday: kind,
  friday: kind,
  saturday: kind,
  sunday: kind,
  reason: shortText,
});

export type WorkingWeekInput = z.infer<typeof workingWeekInputSchema>;

/**
 * A motorcycle's target and maintenance share from a day, and why. Terms from
 * a day that already starts some correct them in place.
 */
export const motorcycleTermsInputSchema = z
  .object({
    motorcycleId: z.uuid(),
    startsOn: day,
    dailyTarget: dailyTargetAmount,
    maintenanceShare: maintenanceShareAmount,
    reason: shortText,
  })
  .superRefine((value, ctx) => addBreaches(ctx, maintenanceShareBreaches(value)));

export type MotorcycleTermsInput = z.infer<typeof motorcycleTermsInputSchema>;
