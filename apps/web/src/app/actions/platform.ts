"use server";

import { z } from "zod";
import {
  paymentFiguresSchema,
  paymentRefusalSchema,
  platformProfileSchema,
  trialExtensionSchema,
} from "@mtm/domain/validation";
import {
  confirmPayment,
  extendTrial,
  recordPayment,
  rejectPayment,
  reopenFleet,
  suspendFleet,
  updatePlatformProfile,
  voidPayment,
} from "@mtm/services";
import { type FormState, OK, failure, formRefusal, revalidateEverything } from "@/lib/form-action";
import { amounts, integer, text } from "@/lib/form-fields";
import { operatorAct } from "@/lib/operator-act";
import { requireRecentPassword } from "@/lib/reauth";
import { isFormAnswer, operatorForAction } from "@/lib/session";

/**
 * The operator's console: payments recorded, confirmed, rejected or voided,
 * trials extended, writing suspended and reopened. Each fleet action names
 * the fleet it acts on; the services refuse anyone who is not an operator,
 * and the database refuses them again.
 */

/** Payments to the platform are whole CFA francs, whatever the fleet's books hold. */
const FRANCS = { operating: { code: "XOF", minorUnitExponent: 0 }, foreign: null } as const;

async function figuresOf(formData: FormData) {
  const read = await amounts(formData, { amount: "operating" }, FRANCS);
  if ("refusal" in read) return { refusal: read.refusal as FormState };
  const parsed = paymentFiguresSchema.safeParse({
    method: text(formData, "method"),
    amount: read.values.amount,
    months: integer(formData, "months"),
    paidOn: text(formData, "paidOn"),
    payerReference: text(formData, "payerReference"),
    plan: text(formData, "plan"),
    note: text(formData, "note"),
  });
  if (!parsed.success) return { refusal: formRefusal(parsed.error) };
  return { figures: parsed.data };
}

function refusalOf(formData: FormData) {
  return paymentRefusalSchema.safeParse({
    paymentId: text(formData, "paymentId"),
    note: text(formData, "note"),
  });
}

/** Money seen arriving, recorded and confirmed at once. */
export const recordFleetPayment = operatorAct(
  "platform.payment.record.failed",
  async (operatorId, fleetId, formData) => {
    const read = await figuresOf(formData);
    if ("refusal" in read) return read.refusal;
    await recordPayment(operatorId, fleetId, read.figures);
    return null;
  },
);

/** A declared payment, confirmed with the figures that arrived. */
export const confirmFleetPayment = operatorAct(
  "platform.payment.confirm.failed",
  async (operatorId, fleetId, formData) => {
    const paymentId = z.uuid().safeParse(text(formData, "paymentId"));
    if (!paymentId.success) return { errorKey: "errors.INVALID_INPUT" };
    const read = await figuresOf(formData);
    if ("refusal" in read) return read.refusal;
    await confirmPayment(operatorId, fleetId, paymentId.data, read.figures);
    return null;
  },
);

/** A declared payment the operator did not find. */
export const rejectFleetPayment = operatorAct(
  "platform.payment.reject.failed",
  async (operatorId, fleetId, formData) => {
    const parsed = refusalOf(formData);
    if (!parsed.success) return formRefusal(parsed.error);
    await rejectPayment(operatorId, fleetId, parsed.data.paymentId, parsed.data.note);
    return null;
  },
);

/** A payment confirmed by mistake. */
export const voidFleetPayment = operatorAct(
  "platform.payment.void.failed",
  async (operatorId, fleetId, formData) => {
    const parsed = refusalOf(formData);
    if (!parsed.success) return formRefusal(parsed.error);
    await voidPayment(operatorId, fleetId, parsed.data.paymentId, parsed.data.note);
    return null;
  },
);

/** More days on a trial. */
export const extendFleetTrial = operatorAct(
  "platform.trial.extend.failed",
  async (operatorId, fleetId, formData) => {
    const parsed = trialExtensionSchema.safeParse({ days: integer(formData, "days") });
    if (!parsed.success) return formRefusal(parsed.error);
    await extendTrial(operatorId, fleetId, parsed.data.days);
    return null;
  },
);

/** Writing closed. */
export const suspendPlatformFleet = operatorAct(
  "platform.fleet.suspend.failed",
  async (operatorId, fleetId) => {
    await suspendFleet(operatorId, fleetId);
    return null;
  },
);

/** Writing reopened after a suspension. */
export const reopenPlatformFleet = operatorAct(
  "platform.fleet.reopen.failed",
  async (operatorId, fleetId) => {
    await reopenFleet(operatorId, fleetId);
    return null;
  },
);

/**
 * The platform's coordinates, written whole. Where fleets send their money is
 * changed with the operator's password confirmed again: a borrowed session
 * must not redirect every fleet's next payment.
 */
export async function savePlatformProfile(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const operator = await operatorForAction();
  if (isFormAnswer(operator)) return operator;
  const parsed = platformProfileSchema.safeParse({
    paymentMobileMoney: text(formData, "paymentMobileMoney"),
    paymentIban: text(formData, "paymentIban"),
    paymentAccountName: text(formData, "paymentAccountName"),
    paymentInstructions: text(formData, "paymentInstructions"),
    supportEmail: text(formData, "supportEmail"),
    supportWhatsapp: text(formData, "supportWhatsapp"),
    notifyEmail: text(formData, "notifyEmail"),
    legalName: text(formData, "legalName"),
    legalAddress: text(formData, "legalAddress"),
    legalEmail: text(formData, "legalEmail"),
    legalForm: text(formData, "legalForm"),
    legalSiret: text(formData, "legalSiret"),
    legalRcs: text(formData, "legalRcs"),
    legalVatNumber: text(formData, "legalVatNumber"),
    vatRegime: text(formData, "vatRegime"),
    vatRatePercent: text(formData, "vatRatePercent"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const reauth = await requireRecentPassword(operator, formData);
  if (reauth) return reauth;
  try {
    await updatePlatformProfile(operator.id, parsed.data);
  } catch (error) {
    return failure(error, "platform.profile.update.failed");
  }
  revalidateEverything();
  return OK;
}
