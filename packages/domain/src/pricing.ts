import { FleetStatus } from "./enums";

/**
 * What a fleet pays the platform, and what a payment opens.
 *
 * The price follows the size of the fleet: the number of motorcycles in
 * service when the payment is worked out picks the plan, and every plan holds
 * the whole product — the plans differ by size, never by what a fleet may do.
 * A year costs ten months. Prices are in CFA francs, whole francs: the
 * platform is paid by mobile money or bank transfer in the franc zone, and a
 * fleet whose books are in the Central African franc sees the same figures in
 * its own franc (the two are at par).
 *
 * Payment is a person confirming money that arrived, so nothing here knows a
 * processor. Whether a fleet may write is `fleetCanWrite` (`enums.ts`).
 */

/** How a plan is known in storage. Held to these words by a CHECK. */
export const SubscriptionPlan = {
  /** Up to three motorcycles in service. */
  ESSENTIAL: "ESSENTIAL",
  /** Four to ten. */
  PRO: "PRO",
  /** Eleven and more. */
  FLEET: "FLEET",
} as const;
export type SubscriptionPlan = (typeof SubscriptionPlan)[keyof typeof SubscriptionPlan];

/** How the money reached the platform. Held to these words by a CHECK. */
export const PaymentMethod = {
  MOBILE_MONEY: "MOBILE_MONEY",
  BANK_TRANSFER: "BANK_TRANSFER",
  CASH: "CASH",
  OTHER: "OTHER",
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

/** Where a payment stands. Held to these words, and their order, by the database. */
export const PaymentStatus = {
  /** A manager says it was paid; an operator has not looked yet. */
  DECLARED: "DECLARED",
  /** An operator saw the money: it opens days of writing and has a receipt. */
  CONFIRMED: "CONFIRMED",
  /** An operator did not find the money, and said why. */
  REJECTED: "REJECTED",
  /** Confirmed by mistake, and cancelled with a note. */
  VOIDED: "VOIDED",
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export interface PlanTerms {
  readonly plan: SubscriptionPlan;
  /** The most motorcycles in service the plan covers; `null` for no ceiling. */
  readonly upToMotorcycles: number | null;
  /** A month, in whole CFA francs. */
  readonly monthly: number;
}

/** The plans, smallest first. The last one has no ceiling. */
export const PLANS: readonly PlanTerms[] = [
  { plan: SubscriptionPlan.ESSENTIAL, upToMotorcycles: 3, monthly: 5_000 },
  { plan: SubscriptionPlan.PRO, upToMotorcycles: 10, monthly: 12_500 },
  { plan: SubscriptionPlan.FLEET, upToMotorcycles: null, monthly: 25_000 },
];

/** The durations a fleet may pay for at once, in months. */
export const BILLING_PERIODS = [1, 3, 6, 12] as const;

/** The most months one payment may cover (a CHECK holds the same number). */
export const MAX_MONTHS_PER_PAYMENT = 36;

/** The most days one extension of a trial may give. */
export const MAX_TRIAL_EXTENSION_DAYS = 90;

/** The francs the prices are written in, by the fleet's own currency. */
export function priceCurrencyFor(fleetCurrencyCode: string): {
  readonly code: "XOF" | "XAF";
  readonly minorUnitExponent: 0;
} {
  return { code: fleetCurrencyCode === "XAF" ? "XAF" : "XOF", minorUnitExponent: 0 };
}

/** The plan a fleet of this many motorcycles in service pays for. */
export function planFor(motorcyclesInService: number): PlanTerms {
  return (
    PLANS.find(
      (terms) => terms.upToMotorcycles === null || motorcyclesInService <= terms.upToMotorcycles,
    ) ?? PLANS[PLANS.length - 1]!
  );
}

/** The terms of one plan by its name. */
function planTerms(plan: SubscriptionPlan): PlanTerms {
  return PLANS.find((terms) => terms.plan === plan)!;
}

/** What `months` of a plan cost: each full year at ten months, the rest at the month. */
export function priceFor(plan: SubscriptionPlan, months: number): number {
  const { monthly } = planTerms(plan);
  const years = Math.floor(months / 12);
  return (years * 10 + (months % 12)) * monthly;
}

/** `YYYY-MM-DD` of a UTC day. */
type CalendarDay = string;

function utcDayOf(instant: Date): CalendarDay {
  return instant.toISOString().slice(0, 10);
}

function addDays(day: CalendarDay, days: number): CalendarDay {
  const at = new Date(`${day}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return utcDayOf(at);
}

/** The same day of the month `months` later, held to that month's last day. */
function addMonths(day: CalendarDay, months: number): CalendarDay {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastOfMonth = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(date, lastOfMonth));
  return utcDayOf(target);
}

/**
 * The days a payment of `months` opens, confirmed on `today` (a UTC day).
 *
 * Paying early never costs a day: a fleet still on trial is covered from the
 * day its trial ends, and one paid through a day ahead from the day after.
 * A fleet whose writing has closed, or a suspended one, is covered from today.
 * An active fleet with no end date (one carried over from a single-fleet
 * deployment) starts from today too.
 */
export function coverageFor(
  fleet: {
    readonly status: FleetStatus;
    readonly trialEndsAt: Date | null;
    readonly paidThroughOn: Date | null;
  },
  months: number,
  today: CalendarDay,
): { readonly from: CalendarDay; readonly through: CalendarDay } {
  let from = today;
  if (fleet.status === FleetStatus.TRIAL && fleet.trialEndsAt !== null) {
    const trialEnd = utcDayOf(fleet.trialEndsAt);
    if (trialEnd > today) from = trialEnd;
  } else if (fleet.status === FleetStatus.ACTIVE && fleet.paidThroughOn !== null) {
    const paidThrough = utcDayOf(fleet.paidThroughOn);
    if (paidThrough >= today) from = addDays(paidThrough, 1);
  }
  return { from, through: addDays(addMonths(from, months), -1) };
}

/** The pattern of a fleet's payment reference: `MT-` and six unambiguous characters. */
export const FLEET_REFERENCE_PATTERN = /^MT-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/;

/**
 * An invoice's number: one continuous platform series per calendar year
 * (`FAC-2026-0001`), chronological and without gaps; the year in the number
 * keeps each year's series short.
 */
export function invoiceNumber(year: number, rank: number): string {
  return `FAC-${year}-${String(rank).padStart(4, "0")}`;
}

/** Prefix of every invoice number issued in `year`, used to count that year's series. */
export function invoiceNumberPrefix(year: number): string {
  return `FAC-${year}-`;
}

/**
 * A credit note's number: one continuous platform series per calendar year
 * (`AVO-2026-0001`), assigned when a confirmed invoice is voided.
 */
export function creditNoteNumber(year: number, rank: number): string {
  return `AVO-${year}-${String(rank).padStart(4, "0")}`;
}

/** Prefix of every credit note issued in `year`. */
export function creditNoteNumberPrefix(year: number): string {
  return `AVO-${year}-`;
}

/**
 * How VAT is shown on a paid invoice. The amount a fleet pays is always the
 * gross the operator confirmed; the regime only splits it on the document.
 *
 * - `franchise` — the seller charges no VAT, under a small-business exemption.
 * - `export` — the seller charges no VAT to customers outside its VAT area.
 * - `standard` — VAT at `ratePercent`, the amount confirmed being the gross.
 *
 * The regime is the operator's own statement, written in the console. Which
 * words the invoice then prints under its totals is `invoiceClauses`
 * (`invoice-mentions.ts`): the French mentions for a seller that names itself
 * French, neutral ones that cite no statute for every other.
 */
export type VatRegime = "franchise" | "export" | "standard";

/** Net, tax and gross for a confirmed payment amount under the operator's VAT regime. */
export function invoiceTotals(
  grossAmount: number,
  regime: VatRegime,
  ratePercent: number,
): {
  readonly net: number;
  readonly tax: number;
  readonly gross: number;
  readonly ratePercent: number;
} {
  if (regime !== "standard" || ratePercent <= 0) {
    return { net: grossAmount, tax: 0, gross: grossAmount, ratePercent: 0 };
  }
  const net = Math.round(grossAmount / (1 + ratePercent / 100));
  return { net, tax: grossAmount - net, gross: grossAmount, ratePercent };
}
