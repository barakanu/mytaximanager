import { z } from "zod";
import type { BusinessDay } from "../calendar/business-day";
import { DriverStatus, MotorcycleStatus } from "../enums";
import { maintenanceShareBreaches } from "../operating-terms";
import { PaperKind } from "../papers";
import { DriverPaperKind } from "../driver-papers";
import {
  addBreaches,
  amount,
  dailyTargetAmount,
  day,
  longText,
  maintenanceShareAmount,
  shortText,
} from "./primitives";

/** The fleet's master data: motorcycles, drivers, who rides what, and the papers. */

export const motorcycleInputSchema = z
  .object({
    number: z.number().int().min(1).max(999),
    make: shortText,
    model: shortText.nullish(),
    plate: shortText.nullish(),
    status: z.enum(MotorcycleStatus).default("ACTIVE"),
    acquiredOn: day,
    enteredServiceOn: day.nullish(),
    leftServiceOn: day.nullish(),
    purchasePrice: amount,
    /** Paid back before the books' first day; counted only for a motorcycle on the road by then. */
    recoveredBeforeBooks: amount.default(0),
    /** The capital partner who brought it; its price is their contribution in kind. */
    contributedById: z.uuid().nullish(),
    dailyTarget: dailyTargetAmount,
    maintenanceShare: maintenanceShareAmount,
    notes: longText.nullish(),
  })
  .superRefine((value, ctx) => addBreaches(ctx, maintenanceShareBreaches(value)))
  .refine((value) => !value.enteredServiceOn || value.enteredServiceOn >= value.acquiredOn, {
    message: "validation.serviceBeforeAcquisition",
    path: ["enteredServiceOn"],
  })
  .refine(
    (value) =>
      !value.leftServiceOn ||
      !value.enteredServiceOn ||
      value.leftServiceOn >= value.enteredServiceOn,
    { message: "validation.exitBeforeService", path: ["leftServiceOn"] },
  )
  // A motorcycle bought and never put into service has no service date to
  // compare the exit with, so without this the only rule left is the database's
  // and the person typing gets a refusal instead of a field message.
  .refine((value) => !value.leftServiceOn || value.leftServiceOn >= value.acquiredOn, {
    message: "validation.exitBeforeAcquisition",
    path: ["leftServiceOn"],
  })
  // A motorcycle sold on no particular day goes on counting as operable for
  // ever, and every report quietly asks it for takings it can no longer bring.
  .refine((value) => value.status !== "SOLD" || Boolean(value.leftServiceOn), {
    message: "validation.soldNeedsExitDate",
    path: ["leftServiceOn"],
  });

export type MotorcycleInput = z.infer<typeof motorcycleInputSchema>;

/**
 * A correction of master data: the record it is, and why it changes. Creating
 * a record rewrites nothing, so only a correction says why — and says it in
 * the schema, like every other correction, rather than in the action that
 * reads the form.
 */
const correctionOf = { id: z.uuid(), reason: shortText };

/** A motorcycle added, with the driver who takes it from the day it enters, if any. */
export const newMotorcycleInputSchema = motorcycleInputSchema.safeExtend({
  riderId: z.uuid().nullish(),
});

/**
 * What a correction that takes a motorcycle or a driver out of the fleet also
 * does, as its form listed and the manager kept ticked: ids of the records
 * the service closes or writes off with it, in the same transaction.
 */
const followUpIds = z.array(z.uuid()).max(200).default([]);

/**
 * A motorcycle corrected. A target and share that differ from those in force
 * apply from `termsFrom` — today when it is left out — so the days before it
 * keep what was asked of them.
 */
export const correctMotorcycleInputSchema = motorcycleInputSchema.safeExtend({
  ...correctionOf,
  closeTaskIds: followUpIds,
  termsFrom: day.nullish(),
});

export const driverInputSchema = z
  .object({
    name: shortText,
    phone: shortText.nullish(),
    status: z.enum(DriverStatus).default("ACTIVE"),
    joinedOn: day,
    leftOn: day.nullish(),
    notes: longText.nullish(),
  })
  .refine((value) => !value.leftOn || value.leftOn >= value.joinedOn, {
    message: "validation.endBeforeStart",
    path: ["leftOn"],
  })
  // A driver marked as gone on no particular day could never have their open
  // assignment closed, and every later day's takings would still name them.
  .refine((value) => value.status !== "LEFT" || Boolean(value.leftOn), {
    message: "common.requiredField",
    path: ["leftOn"],
  });

export type DriverInput = z.infer<typeof driverInputSchema>;

/** A driver added, with the motorcycle they take from the day they join, if any. */
export const newDriverInputSchema = driverInputSchema.safeExtend({
  motorcycleId: z.uuid().nullish(),
  /**
   * Record a licence without a term. The papers page is where the expiry is
   * typed; this is the box the roster used to keep, so a new driver is not
   * missing a licence the manager already saw.
   */
  hasLicence: z.boolean().default(false),
});

export const correctDriverInputSchema = driverInputSchema.safeExtend({
  ...correctionOf,
  closeTaskIds: followUpIds,
  writeOffDebtIds: followUpIds,
});

/** Who rides which motorcycle, from which day. */
const assignmentFields = z.object({
  motorcycleId: z.uuid(),
  driverId: z.uuid(),
  startsOn: day,
  notes: longText.nullish(),
});

/**
 * A driver taking a motorcycle over from a day: an assignment with no last day
 * yet — the previous rider's is closed for them — and why the roster changes.
 */
export const replacementInputSchema = assignmentFields.safeExtend({ reason: shortText });

export const endAssignmentInputSchema = z.object({
  id: z.uuid(),
  endsOn: day,
  reason: shortText,
});

/**
 * Shared fields of a paper a motorcycle or a driver rides under.
 *
 * Every date may be unknown — a certificate whose term nobody has typed in is
 * still worth recording — but two known dates are in order, and a paper of no
 * named kind says what it is. Whether `issuedOn` has happened is the fleet's
 * calendar's to say (`assertNotInTheFuture`); `expiresOn` is a term and lies
 * ahead by nature.
 */
const paperBody = {
  label: shortText.nullish(),
  issuedOn: day.nullish(),
  expiresOn: day.nullish(),
  reference: shortText.nullish(),
  notes: longText.nullish(),
} as const;

type PaperFields = {
  kind: string;
  label?: string | null | undefined;
  issuedOn?: BusinessDay | null | undefined;
  expiresOn?: BusinessDay | null | undefined;
};

/** OTHER needs a label; two known dates stay in order. */
function withPaperRules<T extends z.ZodType<PaperFields>>(schema: T, otherKind: string) {
  return schema
    .refine((value) => value.kind !== otherKind || Boolean(value.label), {
      message: "paper.labelRequired",
      path: ["label"],
    })
    .refine((value) => !value.issuedOn || !value.expiresOn || value.expiresOn >= value.issuedOn, {
      message: "validation.expiryBeforeIssue",
      path: ["expiresOn"],
    });
}

const motorcyclePaperObject = z.object({
  motorcycleId: z.uuid(),
  kind: z.enum(PaperKind),
  ...paperBody,
});

/** A paper a motorcycle rides under. */
export const paperInputSchema = withPaperRules(motorcyclePaperObject, PaperKind.OTHER);

export type PaperInput = z.infer<typeof paperInputSchema>;

export const correctPaperInputSchema = withPaperRules(
  motorcyclePaperObject.safeExtend(correctionOf),
  PaperKind.OTHER,
);

const driverPaperObject = z.object({
  driverId: z.uuid(),
  kind: z.enum(DriverPaperKind),
  ...paperBody,
});

/** A paper a driver rides under: the same rules as a motorcycle's. */
export const driverPaperInputSchema = withPaperRules(driverPaperObject, DriverPaperKind.OTHER);

export type DriverPaperInput = z.infer<typeof driverPaperInputSchema>;

export const correctDriverPaperInputSchema = withPaperRules(
  driverPaperObject.safeExtend(correctionOf),
  DriverPaperKind.OTHER,
);
