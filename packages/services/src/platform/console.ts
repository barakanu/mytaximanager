import type { SubscriptionPayment } from "../billing/subscription";
import {
  FleetStatus,
  PaymentStatus,
  type PlanTerms,
  UTF8_BOM,
  csvRow,
  fleetCanWrite,
  planFor,
  utcCalendarDaysUntil,
} from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { mfaFactorFlags } from "../identity/mfa-flags";
import { asOperator, asOperatorIn } from "./operators";

/**
 * What the operator's console reads: every fleet, every payment, and one
 * fleet in full.
 *
 * The lists come from two definer functions (`platform_fleets`,
 * `platform_payments`) that refuse any actor who is not an operator; one
 * fleet is read inside it, under its own row-level security, like the fleet's
 * managers read it.
 */

/** Days before the end of a trial or a paid period when a fleet counts as "ending soon". */
export const ENDING_SOON_DAYS = 7;

/** How far back the console's "recent signups" look, in days. */
export const RECENT_SIGNUP_DAYS = 30;

interface PlatformManager {
  readonly name: string;
  readonly username: string | null;
  readonly email: string | null;
}

export interface PlatformFleet {
  readonly id: string;
  readonly name: string;
  readonly reference: string;
  readonly status: FleetStatus;
  readonly trialEndsAt: Date | null;
  readonly paidThroughOn: Date | null;
  readonly createdAt: Date;
  readonly contactPhone: string | null;
  readonly motorcyclesInService: number;
  readonly lastEntryAt: Date | null;
  readonly declaredPayments: number;
  readonly managers: readonly PlatformManager[];
  readonly mayWrite: boolean;
  /** Whole UTC days left on the trial or the paid period; null for neither. */
  readonly daysLeft: number | null;
  readonly plan: PlanTerms;
}

/** A payment as the console lists it: the fleet's own view, and which fleet it is. */
export interface PlatformPayment extends SubscriptionPayment {
  readonly fleetId: string;
  readonly fleetName: string;
  readonly fleetReference: string;
  readonly billingAddress: string | null;
  readonly contactPhone: string | null;
  readonly decidedAt: Date | null;
}

type FleetRow = Omit<PlatformFleet, "mayWrite" | "daysLeft" | "plan">;

function daysLeftOf(fleet: FleetRow, now: Date): number | null {
  if (fleet.status === FleetStatus.TRIAL && fleet.trialEndsAt) {
    return utcCalendarDaysUntil(fleet.trialEndsAt, now);
  }
  if (fleet.status === FleetStatus.ACTIVE && fleet.paidThroughOn) {
    return utcCalendarDaysUntil(fleet.paidThroughOn, now);
  }
  return null;
}

/** Every fleet, newest first, with what it may write and how long it has. */
export async function platformFleets(
  operatorId: string,
  now = new Date(),
): Promise<PlatformFleet[]> {
  const rows = await asOperator(
    operatorId,
    (tx) => tx.$queryRaw<FleetRow[]>`SELECT * FROM platform_fleets()`,
  );
  return rows.map((row) => ({
    ...row,
    mayWrite: fleetCanWrite(row, now),
    daysLeft: daysLeftOf(row, now),
    plan: planFor(row.motorcyclesInService),
  }));
}

/**
 * Every payment across fleets, newest first. Two written in the same instant
 * keep the order they were written in: ids are drawn in time order.
 */
export async function platformPayments(operatorId: string): Promise<PlatformPayment[]> {
  const rows = await asOperator(
    operatorId,
    (tx) => tx.$queryRaw<PlatformPayment[]>`SELECT * FROM platform_payments()`,
  );
  return rows.sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (b.id > a.id ? 1 : -1),
  );
}

export interface PlatformOverview {
  readonly fleets: number;
  readonly onTrial: number;
  readonly paying: number;
  /** Writing still open, and a trial or a paid period ending within a week. */
  readonly endingSoon: readonly PlatformFleet[];
  /** Writing closed: a trial run out, a paid period lapsed, or suspended. */
  readonly closed: number;
  readonly declared: readonly PlatformPayment[];
  /** Confirmed this UTC month, per currency. */
  readonly collectedThisMonth: readonly {
    readonly currencyCode: string;
    readonly amount: number;
  }[];
  /** Opened within the last thirty days, newest first. */
  readonly recentSignups: readonly PlatformFleet[];
}

/** The first screen of the console: what needs the operator today. */
export async function platformOverview(
  operatorId: string,
  now = new Date(),
): Promise<PlatformOverview> {
  const [fleets, payments] = await Promise.all([
    platformFleets(operatorId, now),
    platformPayments(operatorId),
  ]);
  const month = now.toISOString().slice(0, 7);
  const collected = new Map<string, number>();
  for (const payment of payments) {
    if (payment.status !== PaymentStatus.CONFIRMED || !payment.decidedAt) continue;
    if (payment.decidedAt.toISOString().slice(0, 7) !== month) continue;
    collected.set(
      payment.currencyCode,
      (collected.get(payment.currencyCode) ?? 0) + payment.amount,
    );
  }
  const thirtyDaysAgo = now.getTime() - RECENT_SIGNUP_DAYS * 86_400_000;
  return {
    fleets: fleets.length,
    onTrial: fleets.filter((fleet) => fleet.status === FleetStatus.TRIAL && fleet.mayWrite).length,
    paying: fleets.filter((fleet) => fleet.status === FleetStatus.ACTIVE && fleet.mayWrite).length,
    endingSoon: fleets
      .filter(
        (fleet) => fleet.mayWrite && fleet.daysLeft !== null && fleet.daysLeft <= ENDING_SOON_DAYS,
      )
      .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0)),
    closed: fleets.filter((fleet) => !fleet.mayWrite).length,
    declared: payments.filter((payment) => payment.status === PaymentStatus.DECLARED),
    collectedThisMonth: [...collected].map(([currencyCode, amount]) => ({ currencyCode, amount })),
    recentSignups: fleets.filter((fleet) => fleet.createdAt.getTime() >= thirtyDaysAgo),
  };
}

export interface PlatformFleetDetail extends PlatformFleet {
  readonly termsAcceptedAt: Date | null;
  readonly currencyCode: string;
  readonly timeZone: string;
  readonly members: readonly {
    readonly userId: string;
    readonly name: string;
    readonly username: string | null;
    readonly email: string | null;
    readonly role: string;
    readonly isActive: boolean;
    /** Whether this account holds a passkey. */
    readonly hasPasskey: boolean;
    /** Whether this account holds a verified TOTP. */
    readonly hasTotp: boolean;
  }[];
  readonly drivers: number;
  readonly payments: readonly PlatformPayment[];
}

/** One fleet, as the operator follows it: who runs it, its size, its payments. */
export async function platformFleet(
  operatorId: string,
  fleetId: string,
  now = new Date(),
): Promise<PlatformFleetDetail> {
  const [fleets, payments] = await Promise.all([
    platformFleets(operatorId, now),
    platformPayments(operatorId),
  ]);
  const fleet = fleets.find((row) => row.id === fleetId);
  if (!fleet) throw notFound("admin.fleet");
  const detail = await asOperatorIn(operatorId, fleetId, async (tx) => {
    const [row, operation, memberships, drivers] = await Promise.all([
      tx.fleet.findUniqueOrThrow({ where: { id: fleetId }, select: { termsAcceptedAt: true } }),
      tx.operation.findUnique({
        where: { fleetId },
        select: { currencyCode: true, timeZone: true },
      }),
      tx.membership.findMany({
        where: { fleetId },
        orderBy: { createdAt: "asc" },
        select: {
          role: true,
          isActive: true,
          user: {
            select: {
              id: true,
              name: true,
              username: true,
              email: true,
              isActive: true,
            },
          },
        },
      }),
      tx.driver.count({ where: { fleetId, status: "ACTIVE" } }),
    ]);
    const factors = await mfaFactorFlags(
      memberships.map((membership) => membership.user.id),
      tx,
    );
    return { row, operation, memberships, drivers, factors };
  });
  return {
    ...fleet,
    termsAcceptedAt: detail.row.termsAcceptedAt,
    currencyCode: detail.operation?.currencyCode ?? "XOF",
    timeZone: detail.operation?.timeZone ?? "UTC",
    members: detail.memberships.map((membership) => ({
      userId: membership.user.id,
      name: membership.user.name,
      username: membership.user.username,
      email: membership.user.email,
      role: membership.role,
      isActive: membership.isActive && membership.user.isActive,
      hasPasskey: detail.factors.get(membership.user.id)?.passkey ?? false,
      hasTotp: detail.factors.get(membership.user.id)?.totp ?? false,
    })),
    drivers: detail.drivers,
    payments: payments.filter((payment) => payment.fleetId === fleetId),
  };
}

/** A receipt as the operator reads it: the fleet's own, outside the fleet. */
export async function platformReceipt(
  operatorId: string,
  fleetId: string,
  paymentId: string,
): Promise<PlatformPayment> {
  const payments = await platformPayments(operatorId);
  const payment = payments.find(
    (row) =>
      row.id === paymentId &&
      row.fleetId === fleetId &&
      (row.status === PaymentStatus.CONFIRMED || row.status === PaymentStatus.VOIDED),
  );
  if (!payment) throw notFound("billing.payment");
  return payment;
}

const PAYMENT_COLUMNS = [
  "receipt_number",
  "credit_note_number",
  "fleet_reference",
  "fleet_name",
  "status",
  "method",
  "plan",
  "months",
  "amount",
  "currency",
  "paid_on",
  "covers_from",
  "covers_through",
  "payer_reference",
  "decided_at",
  "declared_at",
  "note",
] as const;

function day(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/**
 * Every payment as a file for the operator's own books: one row each, the
 * amount in whole francs as stored, oldest first. Columns are named for a
 * machine, as the fleets' exports are.
 */
export async function platformPaymentsCsv(operatorId: string): Promise<string> {
  const payments = [...(await platformPayments(operatorId))].reverse();
  const rows = payments.map((payment) =>
    csvRow([
      payment.receiptNumber,
      payment.creditNoteNumber,
      payment.fleetReference,
      payment.fleetName,
      payment.status,
      payment.method,
      payment.plan,
      payment.months,
      payment.amount,
      payment.currencyCode,
      day(payment.paidOn),
      day(payment.coversFrom),
      day(payment.coversThrough),
      payment.payerReference,
      payment.decidedAt?.toISOString() ?? null,
      payment.createdAt.toISOString(),
      payment.note,
    ]),
  );
  return `${UTF8_BOM}${[csvRow(PAYMENT_COLUMNS), ...rows].join("\r\n")}\r\n`;
}
