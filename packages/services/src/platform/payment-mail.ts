import { FLEET_MANAGER_ROLES, formatMoney } from "@mtm/domain";
import { recordAccountNotice } from "../notifications/account-notices";
import { appOrigin, sendPlatformMail } from "../notifications/platform-mail";
import { type Tx, dateOf } from "./fleet-lock";

/**
 * What a fleet's managers are told about a payment the operator decided: in
 * each one's language, the amount written the way they read it, the days it
 * opens, and the link to its receipt or to the billing page.
 */

export async function managersOf(tx: Tx, fleetId: string) {
  const rows = await tx.membership.findMany({
    where: {
      fleetId,
      isActive: true,
      role: { in: [...FLEET_MANAGER_ROLES] },
      user: { isActive: true },
    },
    select: { user: { select: { id: true, email: true, locale: true, name: true } } },
  });
  return rows.map((row) => row.user);
}

export interface Decided {
  readonly paymentId: string;
  readonly managers: readonly { id: string; email: string | null; locale: string; name: string }[];
  readonly fleet: string;
  readonly amount: number;
  readonly currencyCode: string;
  /** The last day the payment opens; absent on a rejection. */
  readonly through?: string;
  readonly note?: string;
}

function spokenDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    dateOf(day),
  );
}

/** Each manager in their own language, figures written the way they read them. */
export async function writeToManagers(
  message: "paymentConfirmed" | "paymentRejected",
  decided: Decided,
) {
  await Promise.all(
    decided.managers.map((manager) =>
      sendPlatformMail(message, manager.email, manager.locale, {
        name: manager.name,
        fleet: decided.fleet,
        amount: formatMoney(
          decided.amount,
          { code: decided.currencyCode, minorUnitExponent: 0 },
          manager.locale,
        ),
        through: decided.through ? spokenDay(decided.through, manager.locale) : "",
        note: decided.note ?? "",
        receipt: `${appOrigin()}/billing/receipts/${decided.paymentId}`,
        billing: `${appOrigin()}/billing`,
      }),
    ),
  );
  const href =
    message === "paymentConfirmed" ? `/billing/receipts/${decided.paymentId}` : "/billing";
  await Promise.all(
    decided.managers.map((manager) =>
      recordAccountNotice({
        userId: manager.id,
        kind: message,
        dedupeKey: `payment:${manager.id}:${message}:${decided.paymentId}`,
        href,
        fleetName: decided.fleet,
        amount: decided.amount,
        currencyCode: decided.currencyCode,
        throughOn: decided.through ? dateOf(decided.through) : null,
        note: decided.note ?? null,
      }),
    ),
  );
}
