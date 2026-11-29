import {
  FleetStatus,
  MAX_MONTHS_PER_PAYMENT,
  PaymentMethod,
  PaymentStatus,
  SubscriptionPlan,
  coverageFor,
  creditNoteNumber,
  creditNoteNumberPrefix,
  invoiceNumber,
  invoiceNumberPrefix,
  isMemberOf,
  priceCurrencyFor,
} from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { recordAuditEvent, snapshotFor, systemReason } from "../audit/events";
import { FLEET_BILLING, type Tx, cleanText, dateOf, lockedFleet, utcToday } from "./fleet-lock";
import { asOperatorIn } from "./operators";
import { type Decided, managersOf, writeToManagers } from "./payment-mail";

/**
 * What an operator does about money: record a payment seen arriving, confirm
 * one a manager declared (which opens days of writing and numbers an
 * invoice), reject one that never came, void one confirmed by mistake.
 *
 * Every act runs inside the fleet, under the operator's actor, and leaves a
 * row on the fleet's trail. The fleet's managers are written to when a
 * payment is confirmed or rejected; the mail is a courtesy and never decides
 * whether the act happened.
 */

export interface PaymentFigures {
  readonly amount: number;
  readonly months: number;
  readonly plan: SubscriptionPlan;
  readonly method: PaymentMethod;
  readonly paidOn: string;
  readonly payerReference?: string | null;
  readonly note?: string | null;
}

function assertFigures(figures: PaymentFigures, now: Date): void {
  if (!Number.isSafeInteger(figures.amount) || figures.amount <= 0) {
    throw invalidInput("validation.amountPositive", "A payment is a positive amount", {
      field: "amount",
    });
  }
  if (
    !Number.isInteger(figures.months) ||
    figures.months < 1 ||
    figures.months > MAX_MONTHS_PER_PAYMENT
  ) {
    throw invalidInput("billing.monthsRange", "A payment covers 1 to 36 months", {
      field: "months",
      max: MAX_MONTHS_PER_PAYMENT,
    });
  }
  if (!isMemberOf(SubscriptionPlan, figures.plan) || !isMemberOf(PaymentMethod, figures.method)) {
    throw invalidInput("errors.INVALID_INPUT", "Unknown plan or method");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(figures.paidOn) || figures.paidOn > utcToday(now)) {
    throw invalidInput("billing.paidOnInFuture", "A payment is not dated ahead", {
      field: "paidOn",
    });
  }
}

/** The franc a fleet's prices are written in (`priceCurrencyFor`). */
async function currencyOf(tx: Tx, fleetId: string): Promise<string> {
  const operation = await tx.operation.findUnique({
    where: { fleetId },
    select: { currencyCode: true },
  });
  return priceCurrencyFor(operation?.currencyCode ?? "XOF").code;
}

/**
 * Opens what a confirmed payment pays for: ACTIVE through the last day it
 * covers. The trial end is kept as history; a trial still running is not
 * shortened, since the paid days begin where it ends.
 */
async function extendWriting(
  tx: Tx,
  operatorId: string,
  fleet: Awaited<ReturnType<typeof lockedFleet>>,
  coversThrough: string,
): Promise<void> {
  const updated = await tx.fleet.update({
    where: { id: fleet.id },
    data: { status: FleetStatus.ACTIVE, paidThroughOn: dateOf(coversThrough) },
    select: FLEET_BILLING,
  });
  await recordAuditEvent(tx, {
    fleetId: fleet.id,
    actorId: operatorId,
    action: "REACTIVATE",
    entityType: "Fleet",
    entityId: fleet.id,
    reason: systemReason("paymentConfirmed"),
    lineageId: fleet.id,
    before: snapshotFor("Fleet", fleet),
    after: snapshotFor("Fleet", updated),
  });
}

/** Next number in this UTC year's platform invoice series (`FAC-YYYY-NNNN`). */
async function nextInvoiceNumber(tx: Tx, now: Date): Promise<string> {
  const year = now.getUTCFullYear();
  const prefix = invoiceNumberPrefix(year);
  const numbered = await tx.subscriptionPayment.count({
    where: { receiptNumber: { startsWith: prefix } },
  });
  return invoiceNumber(year, numbered + 1);
}

/** Next number in this UTC year's credit-note series (`AVO-YYYY-NNNN`). */
async function nextCreditNoteNumber(tx: Tx, now: Date): Promise<string> {
  const year = now.getUTCFullYear();
  const prefix = creditNoteNumberPrefix(year);
  const numbered = await tx.subscriptionPayment.count({
    where: { creditNoteNumber: { startsWith: prefix } },
  });
  return creditNoteNumber(year, numbered + 1);
}

/**
 * What confirming writes, wherever the payment came from: the days it opens
 * from the fleet's standing, its invoice number, the operator who decided,
 * the fleet extended — and what the managers are told.
 */
async function confirmInto(
  tx: Tx,
  operatorId: string,
  fleetId: string,
  figures: Omit<PaymentFigures, "payerReference">,
  now: Date,
  write: (confirmation: {
    readonly coversFrom: Date;
    readonly coversThrough: Date;
    readonly receiptNumber: string;
    readonly decidedById: string;
    readonly decidedAt: Date;
    readonly note: string | null;
  }) => Promise<{ readonly id: string; readonly currencyCode: string }>,
): Promise<Decided & { readonly coversThrough: string }> {
  const fleet = await lockedFleet(tx, fleetId);
  if (!fleet.billingAddress?.trim()) {
    throw conflict(
      "billing.needBillingAddress",
      "A billing address is needed before an invoice is issued",
    );
  }
  const covers = coverageFor(fleet, figures.months, utcToday(now));
  const payment = await write({
    coversFrom: dateOf(covers.from),
    coversThrough: dateOf(covers.through),
    receiptNumber: await nextInvoiceNumber(tx, now),
    decidedById: operatorId,
    decidedAt: now,
    note: cleanText(figures.note, 500),
  });
  await extendWriting(tx, operatorId, fleet, covers.through);
  return {
    paymentId: payment.id,
    coversThrough: covers.through,
    managers: await managersOf(tx, fleetId),
    fleet: fleet.name,
    amount: figures.amount,
    currencyCode: payment.currencyCode,
    through: covers.through,
  };
}

/**
 * Records money the operator saw arrive, with no declaration before it:
 * confirmed at once, a receipt numbered, writing opened.
 */
export async function recordPayment(
  operatorId: string,
  fleetId: string,
  figures: PaymentFigures,
  now = new Date(),
): Promise<{ readonly id: string; readonly coversThrough: string }> {
  assertFigures(figures, now);
  const decided = await asOperatorIn(operatorId, fleetId, async (tx) => {
    const currencyCode = await currencyOf(tx, fleetId);
    return confirmInto(tx, operatorId, fleetId, figures, now, async (confirmation) => {
      const payment = await tx.subscriptionPayment.create({
        data: {
          fleetId,
          status: PaymentStatus.CONFIRMED,
          method: figures.method,
          amount: figures.amount,
          currencyCode,
          months: figures.months,
          plan: figures.plan,
          paidOn: dateOf(figures.paidOn),
          payerReference: cleanText(figures.payerReference, 120),
          ...confirmation,
        },
      });
      await recordAuditEvent(tx, {
        fleetId,
        actorId: operatorId,
        action: "CREATE",
        entityType: "SubscriptionPayment",
        entityId: payment.id,
        lineageId: payment.id,
        after: snapshotFor("SubscriptionPayment", payment),
      });
      return payment;
    });
  });
  await writeToManagers("paymentConfirmed", decided);
  return { id: decided.paymentId, coversThrough: decided.coversThrough };
}

/** A payment of this fleet, in the state an act expects it in. */
async function paymentIn(
  tx: Tx,
  fleetId: string,
  paymentId: string,
  expected: "DECLARED" | "CONFIRMED",
) {
  const payment = await tx.subscriptionPayment.findFirst({ where: { id: paymentId, fleetId } });
  if (!payment) throw notFound("billing.payment");
  if (payment.status !== expected) {
    throw expected === "DECLARED"
      ? conflict("billing.paymentAlreadyDecided", "This payment was already decided")
      : conflict("billing.paymentNotConfirmed", "Only a confirmed payment can be voided");
  }
  return payment;
}

/** The decision on a payment, on the fleet's trail beside the payment it changed. */
async function recordDecision(
  tx: Tx,
  operatorId: string,
  reason: "paymentConfirmed" | "paymentRejected" | "paymentVoided",
  before: Parameters<typeof snapshotFor>[1] & { readonly id: string; readonly fleetId: string },
  after: Parameters<typeof snapshotFor>[1],
): Promise<void> {
  await recordAuditEvent(tx, {
    fleetId: before.fleetId,
    actorId: operatorId,
    action: "UPDATE",
    entityType: "SubscriptionPayment",
    entityId: before.id,
    lineageId: before.id,
    reason: systemReason(reason),
    before: snapshotFor("SubscriptionPayment", before),
    after: snapshotFor("SubscriptionPayment", after),
  });
}

/**
 * Confirms a payment a manager declared, with the figures the operator found:
 * the amount that arrived, the months and the plan it pays for.
 */
export async function confirmPayment(
  operatorId: string,
  fleetId: string,
  paymentId: string,
  figures: Omit<PaymentFigures, "payerReference">,
  now = new Date(),
): Promise<{ readonly coversThrough: string }> {
  assertFigures(figures, now);
  const decided = await asOperatorIn(operatorId, fleetId, async (tx) => {
    await lockedFleet(tx, fleetId);
    const payment = await paymentIn(tx, fleetId, paymentId, "DECLARED");
    return confirmInto(tx, operatorId, fleetId, figures, now, async (confirmation) => {
      const confirmed = await tx.subscriptionPayment.update({
        where: { id: paymentId },
        data: {
          status: PaymentStatus.CONFIRMED,
          amount: figures.amount,
          months: figures.months,
          plan: figures.plan,
          method: figures.method,
          paidOn: dateOf(figures.paidOn),
          ...confirmation,
        },
      });
      await recordDecision(tx, operatorId, "paymentConfirmed", payment, confirmed);
      return confirmed;
    });
  });
  await writeToManagers("paymentConfirmed", decided);
  return { coversThrough: decided.coversThrough };
}

function requiredNote(note: string): string {
  const cleaned = cleanText(note, 500);
  if (!cleaned) throw invalidInput("common.requiredField", "Say why", { field: "note" });
  return cleaned;
}

/** Turns down a declared payment the operator did not find, saying why. */
export async function rejectPayment(
  operatorId: string,
  fleetId: string,
  paymentId: string,
  note: string,
  now = new Date(),
): Promise<void> {
  const why = requiredNote(note);
  const decided = await asOperatorIn(operatorId, fleetId, async (tx) => {
    const fleet = await lockedFleet(tx, fleetId);
    const payment = await paymentIn(tx, fleetId, paymentId, "DECLARED");
    const rejected = await tx.subscriptionPayment.update({
      where: { id: paymentId },
      data: { status: PaymentStatus.REJECTED, decidedById: operatorId, decidedAt: now, note: why },
    });
    await recordDecision(tx, operatorId, "paymentRejected", payment, rejected);
    return {
      paymentId,
      managers: await managersOf(tx, fleetId),
      fleet: fleet.name,
      amount: payment.amount,
      currencyCode: payment.currencyCode,
      note: why,
    };
  });
  await writeToManagers("paymentRejected", decided);
}

/**
 * Cancels a payment confirmed by mistake. When it was the one that set the
 * paid-through day, that day goes back to the eve of what it covered.
 */
export async function voidPayment(
  operatorId: string,
  fleetId: string,
  paymentId: string,
  note: string,
  now = new Date(),
): Promise<void> {
  const why = requiredNote(note);
  await asOperatorIn(operatorId, fleetId, async (tx) => {
    const fleet = await lockedFleet(tx, fleetId);
    const payment = await paymentIn(tx, fleetId, paymentId, "CONFIRMED");
    const voided = await tx.subscriptionPayment.update({
      where: { id: paymentId },
      data: {
        status: PaymentStatus.VOIDED,
        note: why,
        // A confirmed invoice that is taken back gets a credit note in the
        // platform's AVO series; a row without a number was never invoiced.
        ...(payment.receiptNumber ? { creditNoteNumber: await nextCreditNoteNumber(tx, now) } : {}),
      },
    });
    await recordDecision(tx, operatorId, "paymentVoided", payment, voided);
    if (
      payment.coversFrom &&
      payment.coversThrough &&
      fleet.paidThroughOn?.getTime() === payment.coversThrough.getTime()
    ) {
      const eve = new Date(payment.coversFrom.getTime() - 86_400_000);
      const updated = await tx.fleet.update({
        where: { id: fleetId },
        data: { paidThroughOn: eve },
        select: FLEET_BILLING,
      });
      await recordAuditEvent(tx, {
        fleetId,
        actorId: operatorId,
        action: "UPDATE",
        entityType: "Fleet",
        entityId: fleetId,
        lineageId: fleetId,
        reason: systemReason("paymentVoided"),
        before: snapshotFor("Fleet", fleet),
        after: snapshotFor("Fleet", updated),
      });
    }
  });
}
