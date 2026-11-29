import { z } from "zod";
import {
  MAX_MONTHS_PER_PAYMENT,
  MAX_TRIAL_EXTENSION_DAYS,
  PaymentMethod,
  SubscriptionPlan,
} from "../pricing";
import type { PlatformProfile } from "../platform-profile";
import { Role } from "../enums";
import { emailSchema, newPassword, usernameSchema } from "./identity";
import { positiveAmount, shortText } from "./primitives";

/**
 * What the platform's own forms send: opening a fleet, recovering a password,
 * joining by invitation, and paying — declared by a manager, recorded or
 * decided by an operator.
 */

/** What the platform reaches the owner on: as typed, short. */
const contactPhone = z
  .string()
  .trim()
  .max(40, "validation.textTooLong")
  .nullish()
  .transform((value) => (value ? value : null));

/** Postal address printed on paid invoices as the buyer. */
const billingAddress = z
  .string()
  .trim()
  .max(500, "validation.textTooLong")
  .nullish()
  .transform((value) => (value ? value : null));

const fleetName = z
  .string({ message: "common.requiredField" })
  .trim()
  .min(1, "common.requiredField")
  .max(120, "validation.textTooLong");

/** A fleet's own choices, the two the books fix once money exists among them. */
export const fleetChoiceSchema = z.object({
  fleetName,
  timeZone: z.string().trim().min(1, "common.requiredField").max(64),
  currencyCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "validation.currencyCodeFormat"),
  contactPhone,
});

/**
 * Opening a fleet from the public site. The address is required: it is how a
 * password comes back, and it signs in; a handle is an option beside it.
 */
export const signupSchema = fleetChoiceSchema.extend({
  name: shortText.max(120, "validation.textTooLong"),
  username: usernameSchema.nullish(),
  email: emailSchema,
  password: newPassword,
});

/** A fleet renamed, reached elsewhere, or billed at a new address. */
export const fleetProfileSchema = z.object({ name: fleetName, contactPhone, billingAddress });

/** "I forgot": a handle or an address. */
export const passwordResetRequestSchema = z.object({
  identifier: z.string().trim().min(1, "validation.identifierRequired").max(200),
});

/** A new password chosen through a link. */
export const passwordResetSchema = z.object({
  token: z.string().min(16).max(200),
  password: newPassword,
});

/** A link offering a role. */
export const invitationSchema = z.object({ role: z.enum(Role) });

/** An account opened from an invitation: the invitee's own identifiers. */
export const invitedAccountSchema = z.object({
  token: z.string().min(16).max(200),
  name: shortText.max(120, "validation.textTooLong"),
  username: usernameSchema,
  email: emailSchema.nullish(),
  password: newPassword,
});

const months = z
  .number({ message: "common.requiredField" })
  .int("billing.monthsRange")
  .min(1, "billing.monthsRange")
  .max(MAX_MONTHS_PER_PAYMENT, "billing.monthsRange");

const payerReference = z
  .string()
  .trim()
  .max(120, "validation.textTooLong")
  .nullish()
  .transform((value) => (value ? value : null));

/** "We paid": how, how much, for how long, and the payer's own reference. */
export const paymentDeclarationSchema = z.object({
  method: z.enum(PaymentMethod),
  amount: positiveAmount,
  months,
  paidOn: z.iso.date({ message: "validation.dateFormat" }),
  payerReference,
});

/** What an operator found: the figures that confirm a payment, or record one. */
export const paymentFiguresSchema = paymentDeclarationSchema.extend({
  plan: z.enum(SubscriptionPlan),
  note: z
    .string()
    .trim()
    .max(500, "validation.textTooLong")
    .nullish()
    .transform((value) => (value ? value : null)),
});

/** A payment turned down or voided, and why. */
export const paymentRefusalSchema = z.object({
  paymentId: z.uuid(),
  note: z.string().trim().min(1, "common.requiredField").max(500, "validation.textTooLong"),
});

/** More days on a trial. */
/** A note a manager sends the operator. One paragraph, not a thread. */
export const productFeedbackSchema = z.object({
  body: z.string().trim().min(1, "common.requiredField").max(2000, "validation.textTooLong"),
});

export const trialExtensionSchema = z.object({
  days: z
    .number({ message: "common.requiredField" })
    .int("billing.extensionRange")
    .min(1, "billing.extensionRange")
    .max(MAX_TRIAL_EXTENSION_DAYS, "billing.extensionRange"),
});

/** A field of the platform's coordinates: trimmed, and null when left empty. */
function optionalLine(max: number) {
  return z
    .string()
    .trim()
    .max(max, "validation.textTooLong")
    .nullish()
    .transform((value) => (value ? value : null));
}

/** An address the platform may be written to, or nothing. */
const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "validation.textTooLong")
  .nullish()
  .transform((value) => (value ? value : null))
  .pipe(z.email({ message: "validation.invalidEmail" }).nullable());

/** The platform's coordinates, as the console's form sends them, whole. */
export const platformProfileSchema = z.object({
  paymentMobileMoney: optionalLine(1000),
  paymentIban: optionalLine(64),
  paymentAccountName: optionalLine(200),
  paymentInstructions: optionalLine(1000),
  supportEmail: optionalEmail,
  supportWhatsapp: optionalLine(40),
  notifyEmail: optionalEmail,
  legalName: optionalLine(200),
  legalAddress: optionalLine(500),
  legalEmail: optionalEmail,
  legalForm: optionalLine(100),
  legalSiret: optionalLine(40),
  legalRcs: optionalLine(100),
  legalVatNumber: optionalLine(40),
  vatRegime: z.enum(["franchise", "export", "standard"]),
  vatRatePercent: z.coerce
    .number()
    .int("validation.wholeNumber")
    .min(0, "validation.wholeNumber")
    .max(100, "validation.wholeNumber"),
}) satisfies z.ZodType<PlatformProfile, unknown>;
