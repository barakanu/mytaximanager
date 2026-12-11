import { prisma } from "@mtm/database";
import {
  BILLING_PERIODS,
  FleetStatus,
  MAX_MONTHS_PER_PAYMENT,
  PaymentMethod,
  PaymentStatus,
  type PlanTerms,
  type SubscriptionPlan,
  businessDayToDate,
  fleetCanWrite,
  formatMoney,
  isMemberOf,
  planFor,
  priceCurrencyFor,
  priceFor,
  utcCalendarDaysUntil,
} from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { recordAuditEvent, snapshotFor, systemReason } from "../audit/events";
import { assertActiveManager } from "../identity/authorization";
import { tellOperator } from "../notifications/platform-mail";
import type { Actor } from "../shared/actor";
import { setActor } from "../shared/fleet-context";
import { currentBusinessDay } from "../shared/terms";

/**
 * A fleet's subscription as its managers see it: where writing stands, the
 * plan its size calls for and what each duration costs, the payments it
 * declared and the receipts of those confirmed.
 *
 * Declaring a payment is open to a manager whatever the fleet's state — above
 * all once writing has closed, which is when it matters. While a declaration
 * waits, writing stays open (unless an operator has suspended the fleet);
 * confirming numbers the invoice and dates the paid days.
 */

export interface SubscriptionPayment {
  readonly id: string;
  readonly status: PaymentStatus;
  readonly method: PaymentMethod;
  readonly amount: number;
  readonly currencyCode: string;
  readonly months: number;
  readonly plan: SubscriptionPlan;
  readonly paidOn: Date;
  readonly payerReference: string | null;
  readonly coversFrom: Date | null;
  readonly coversThrough: Date | null;
  readonly receiptNumber: string | null;
  readonly creditNoteNumber: string | null;
  readonly note: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Last confirmed payment's length and method, priced at today's plan. */
export interface LastRenewal {
  readonly months: number;
  readonly method: PaymentMethod;
  readonly amount: number;
}

export interface SubscriptionView {
  readonly name: string;
  readonly reference: string;
  readonly status: FleetStatus;
  readonly trialEndsAt: Date | null;
  readonly paidThroughOn: Date | null;
  readonly mayWrite: boolean;
  /** Trial or paid period has lapsed, and a declaration is still waiting. */
  readonly pendingDeclaration: boolean;
  /** Whole UTC days left on the trial or the paid period; null for neither. */
  readonly daysLeft: number | null;
  /** Buyer address printed on paid invoices; required before a declaration. */
  readonly billingAddress: string | null;
  readonly motorcyclesInService: number;
  readonly plan: PlanTerms;
  readonly currency: { readonly code: string; readonly minorUnitExponent: number };
  readonly prices: readonly { readonly months: number; readonly amount: number }[];
  /** Null until a payment has been confirmed; the form's one-tap renewal. */
  readonly lastRenewal: LastRenewal | null;
  readonly payments: readonly SubscriptionPayment[];
}

const PAYMENT_FIELDS = {
  id: true,
  status: true,
  method: true,
  amount: true,
  currencyCode: true,
  months: true,
  plan: true,
  paidOn: true,
  payerReference: true,
  coversFrom: true,
  coversThrough: true,
  receiptNumber: true,
  creditNoteNumber: true,
  note: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** How many motorcycles are in service on the fleet's own today. */
async function motorcyclesInService(fleetId: string): Promise<number> {
  const today = businessDayToDate(await currentBusinessDay());
  return prisma.motorcycle.count({
    where: {
      fleetId,
      enteredServiceOn: { not: null, lte: today },
      OR: [{ leftServiceOn: null }, { leftServiceOn: { gte: today } }],
    },
  });
}

/** Everything the billing screen says, for anyone in the fleet. */
export async function subscriptionView(actor: Actor, now = new Date()): Promise<SubscriptionView> {
  const [fleet, operation, inService, payments] = await Promise.all([
    prisma.fleet.findUnique({
      where: { id: actor.fleetId },
      select: {
        name: true,
        reference: true,
        status: true,
        trialEndsAt: true,
        paidThroughOn: true,
        billingAddress: true,
      },
    }),
    prisma.operation.findUnique({
      where: { fleetId: actor.fleetId },
      select: { currencyCode: true },
    }),
    motorcyclesInService(actor.fleetId),
    prisma.subscriptionPayment.findMany({
      where: { fleetId: actor.fleetId },
      orderBy: { createdAt: "desc" },
      select: PAYMENT_FIELDS,
    }),
  ]);
  if (!fleet) throw notFound("admin.fleet");
  const plan = planFor(inService);
  const subscribed = fleetCanWrite(fleet, now);
  const pendingDeclaration =
    !subscribed &&
    fleet.status !== FleetStatus.SUSPENDED &&
    payments.some((payment) => payment.status === PaymentStatus.DECLARED);
  const daysLeft =
    fleet.status === FleetStatus.TRIAL && fleet.trialEndsAt
      ? utcCalendarDaysUntil(fleet.trialEndsAt, now)
      : fleet.status === FleetStatus.ACTIVE && fleet.paidThroughOn
        ? utcCalendarDaysUntil(fleet.paidThroughOn, now)
        : null;
  const lastConfirmed = (payments as SubscriptionPayment[]).find(
    (payment) => payment.status === PaymentStatus.CONFIRMED,
  );
  const lastRenewal: LastRenewal | null = lastConfirmed
    ? {
        months: lastConfirmed.months,
        method: lastConfirmed.method,
        amount: priceFor(plan.plan, lastConfirmed.months),
      }
    : null;
  return {
    ...fleet,
    mayWrite: subscribed || pendingDeclaration,
    pendingDeclaration,
    daysLeft,
    motorcyclesInService: inService,
    plan,
    currency: priceCurrencyFor(operation?.currencyCode ?? "XOF"),
    prices: BILLING_PERIODS.map((months) => ({ months, amount: priceFor(plan.plan, months) })),
    lastRenewal,
    payments: payments as SubscriptionPayment[],
  };
}

export interface PaymentDeclaration {
  readonly method: string;
  readonly amount: number;
  readonly months: number;
  readonly paidOn: string;
  readonly payerReference?: string | null;
}

/**
 * Says the fleet paid: the operator is told, and confirms it from the console
 * once the money is seen. The plan is the one the fleet's size calls for
 * today; the operator may correct it when confirming.
 */
export async function declarePayment(
  actor: Actor,
  declaration: PaymentDeclaration,
  now = new Date(),
): Promise<{ readonly id: string }> {
  await assertActiveManager(prisma, actor);
  if (!isMemberOf(PaymentMethod, declaration.method)) {
    throw invalidInput("errors.INVALID_INPUT", "Unknown payment method", { field: "method" });
  }
  if (!Number.isSafeInteger(declaration.amount) || declaration.amount <= 0) {
    throw invalidInput("validation.amountPositive", "A payment is a positive amount", {
      field: "amount",
    });
  }
  if (
    !Number.isInteger(declaration.months) ||
    declaration.months < 1 ||
    declaration.months > MAX_MONTHS_PER_PAYMENT
  ) {
    throw invalidInput("billing.monthsRange", "A payment covers 1 to 36 months", {
      field: "months",
      max: MAX_MONTHS_PER_PAYMENT,
    });
  }
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(declaration.paidOn) ||
    declaration.paidOn > now.toISOString().slice(0, 10)
  ) {
    throw invalidInput("billing.paidOnInFuture", "A payment is not dated ahead", {
      field: "paidOn",
    });
  }
  const payerReference = declaration.payerReference?.trim().slice(0, 120) || null;
  const plan = planFor(await motorcyclesInService(actor.fleetId));

  const declared = await prisma.$transaction(async (tx) => {
    await assertActiveManager(tx, actor);
    const fleet = await tx.fleet.findUniqueOrThrow({
      where: { id: actor.fleetId },
      select: { name: true, reference: true, billingAddress: true },
    });
    if (!fleet.billingAddress?.trim()) {
      throw conflict(
        "billing.needBillingAddress",
        "A billing address is needed before a payment is declared",
      );
    }
    const operation = await tx.operation.findUnique({
      where: { fleetId: actor.fleetId },
      select: { currencyCode: true },
    });
    const currencyCode = priceCurrencyFor(operation?.currencyCode ?? "XOF").code;
    const payment = await tx.subscriptionPayment.create({
      data: {
        fleetId: actor.fleetId,
        status: PaymentStatus.DECLARED,
        method: declaration.method,
        amount: declaration.amount,
        currencyCode,
        months: declaration.months,
        plan: plan.plan,
        paidOn: new Date(`${declaration.paidOn}T00:00:00.000Z`),
        payerReference,
        declaredById: actor.id,
      },
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "CREATE",
      entityType: "SubscriptionPayment",
      entityId: payment.id,
      lineageId: payment.id,
      after: snapshotFor("SubscriptionPayment", payment),
    });
    return { id: payment.id, fleet, currencyCode };
  });

  await tellOperator("operatorPaymentDeclared", {
    fleet: declared.fleet.name,
    reference: declared.fleet.reference,
    amount: formatMoney(
      declaration.amount,
      { code: declared.currencyCode, minorUnitExponent: 0 },
      "fr",
    ),
    months: declaration.months,
    method: declaration.method,
    payerReference: payerReference ?? "—",
  });
  return { id: declared.id };
}

/**
 * A manager takes back a declaration the operator has not yet looked at.
 * Confirmed or rejected payments stay; only `DECLARED` may go.
 */
export async function withdrawDeclaredPayment(
  actor: Actor,
  paymentId: string,
  now = new Date(),
): Promise<void> {
  await assertActiveManager(prisma, actor);
  await prisma.$transaction(async (tx) => {
    await assertActiveManager(tx, actor);
    await setActor(tx, actor.id);
    const payment = await tx.subscriptionPayment.findFirst({
      where: { id: paymentId, fleetId: actor.fleetId, status: PaymentStatus.DECLARED },
    });
    if (!payment) throw notFound("billing.payment");
    const withdrawn = await tx.subscriptionPayment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.REJECTED,
        decidedById: actor.id,
        decidedAt: now,
        note: systemReason("paymentWithdrawn"),
      },
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "UPDATE",
      entityType: "SubscriptionPayment",
      entityId: payment.id,
      lineageId: payment.id,
      reason: systemReason("paymentWithdrawn"),
      before: snapshotFor("SubscriptionPayment", payment),
      after: snapshotFor("SubscriptionPayment", withdrawn),
    });
  });
}

export interface PaymentReceipt extends SubscriptionPayment {
  readonly fleetName: string;
  readonly fleetReference: string;
  readonly contactPhone: string | null;
  readonly billingAddress: string | null;
  readonly decidedAt: Date | null;
}

/** A confirmed (or since voided) payment's invoice, for anyone in the fleet. */
export async function paymentReceipt(actor: Actor, paymentId: string): Promise<PaymentReceipt> {
  const payment = await prisma.subscriptionPayment.findFirst({
    where: {
      id: paymentId,
      fleetId: actor.fleetId,
      status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.VOIDED] },
    },
    select: {
      ...PAYMENT_FIELDS,
      decidedAt: true,
      fleet: {
        select: { name: true, reference: true, contactPhone: true, billingAddress: true },
      },
    },
  });
  if (!payment) throw notFound("billing.payment");
  const { fleet, ...rest } = payment;
  return {
    ...(rest as SubscriptionPayment & { decidedAt: Date | null }),
    fleetName: fleet.name,
    fleetReference: fleet.reference,
    contactPhone: fleet.contactPhone,
    billingAddress: fleet.billingAddress,
  };
}
