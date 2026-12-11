import { FleetStatus, fleetCanWrite } from "./enums";
import { EVERY_DAY, type OperationSeed, assertValidOperationSeed } from "./operating-terms";

/**
 * What a fleet pays and what a new one starts from.
 *
 * Whether a fleet may write is `fleetCanWrite` (`enums.ts`); this file holds
 * the time around it: the length of the trial, when managers are nudged, and
 * the terms a fleet that signs up on its own begins with. What a fleet pays,
 * and what a payment opens, is `pricing.ts`.
 */

/**
 * Fixed id of the fleet that absorbed a pre-SaaS single-fleet database
 *. Seeds and tests
 * that still mean "the one fleet" use this id.
 */
export const LEGACY_FLEET_ID = "00000000-0000-7000-8000-000000000001";

/** Days a new fleet may write its books before a payment is needed. */
export const TRIAL_DAYS = 30;

/** When a trial that starts at `from` ends. */
export function trialEndsAt(from: Date): Date {
  return new Date(from.getTime() + TRIAL_DAYS * 24 * 3600 * 1000);
}

/** UTC calendar day `YYYY-MM-DD` of an instant (or a date column). */
function utcCalendarDay(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/**
 * Whole UTC calendar days from `now`'s day to `until`'s day.
 * Positive when `until` is still ahead; zero on the same day; negative when past.
 */
export function utcCalendarDaysUntil(until: Date, now: Date): number {
  const MS_PER_DAY = 86_400_000;
  const untilMs = Date.parse(`${utcCalendarDay(until)}T00:00:00.000Z`);
  const nowMs = Date.parse(`${utcCalendarDay(now)}T00:00:00.000Z`);
  return Math.round((untilMs - nowMs) / MS_PER_DAY);
}

/**
 * Days before a trial ends when managers get a nudge, the end day, and — as
 * negative days — the days after it when a fleet that let writing close is
 * written to again: three days on, while the books are fresh, and ten days
 * on, once. Nothing after that: a daily reminder of a lapse stops being read.
 */
const TRIAL_REMINDER_DAYS = [3, 0, -3, -10] as const;

/** The same for a paid period: a week before, the last day, then twice after. */
const PAID_THROUGH_REMINDER_DAYS = [7, 0, -3, -10] as const;

/** Whether managers should be nudged about a trial ending on this run. */
export function shouldRemindTrialEnding(trialEndsAt: Date, now: Date): boolean {
  const days = utcCalendarDaysUntil(trialEndsAt, now);
  return (TRIAL_REMINDER_DAYS as readonly number[]).includes(days);
}

/** Whether managers should be nudged about paid-through ending on this run. */
export function shouldRemindPaidThroughEnding(paidThroughOn: Date, now: Date): boolean {
  const days = utcCalendarDaysUntil(paidThroughOn, now);
  return (PAID_THROUGH_REMINDER_DAYS as readonly number[]).includes(days);
}

/**
 * Whole UTC days left at which the shell says access is about to end.
 * Mail still fires only on the reminder days; the screen stays quiet until
 * a week remains, then stays up through the last day writing is still open.
 */
const SUBSCRIPTION_NUDGE_DAYS = 7;

export type SubscriptionNudge =
  | { readonly kind: "trial"; readonly days: number }
  | { readonly kind: "renewal"; readonly days: number };

/**
 * What the shell should say while writing is still open and the trial or the
 * paid period is inside the last week. Null when writing is already closed
 * (that banner is separate) or when more than a week remains.
 */
export function subscriptionNudge(
  fleet: {
    readonly status: FleetStatus;
    readonly trialEndsAt: Date | null;
    readonly paidThroughOn: Date | null;
  },
  now: Date,
): SubscriptionNudge | null {
  if (!fleetCanWrite(fleet, now)) return null;
  if (fleet.status === FleetStatus.TRIAL && fleet.trialEndsAt !== null) {
    const days = utcCalendarDaysUntil(fleet.trialEndsAt, now);
    if (days >= 0 && days <= SUBSCRIPTION_NUDGE_DAYS) return { kind: "trial", days };
  }
  if (fleet.status === FleetStatus.ACTIVE && fleet.paidThroughOn !== null) {
    const days = utcCalendarDaysUntil(fleet.paidThroughOn, now);
    if (days >= 0 && days <= SUBSCRIPTION_NUDGE_DAYS) return { kind: "renewal", days };
  }
  return null;
}

/** Whether the runtime knows this ISO 4217 code. */
export function isKnownCurrency(code: string): boolean {
  return Intl.supportedValuesOf("currency").includes(code);
}

/**
 * How many minor units one major unit of a currency splits into, as its
 * exponent (2 for centimes, 0 for a currency with no subunit): the platform's
 * own runtime knows it, so no list of currencies is kept here.
 */
function currencyExponent(code: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
    .maximumFractionDigits!;
}

/**
 * A full day, in major units, that a fleet signing up starts from: what a
 * motorcycle-taxi commonly hands over in a day where that currency is spent,
 * so the first screens read sensibly before the manager sets the fleet's own.
 * A currency not named here starts from a round figure the manager changes.
 */
const STARTING_DAILY_TARGET_MAJOR: Readonly<Record<string, number>> = {
  XOF: 5_000,
  XAF: 5_000,
  GNF: 50_000,
  CDF: 15_000,
  NGN: 5_000,
  GHS: 60,
  EUR: 10,
  USD: 10,
};
const OTHER_CURRENCY_DAILY_TARGET_MAJOR = 60;

/**
 * The terms a fleet that signs up on its own starts from: the example five-day
 * week, a day worth what its currency commonly pays for one
 * (`STARTING_DAILY_TARGET_MAJOR`), no maintenance fund, and no peg. The manager changes every figure in Settings; the zone and
 * the currency, which the books fix once money exists, are the two the form asks.
 */
export function signupOperationSeed(choice: {
  readonly timeZone: string;
  readonly currencyCode: string;
}): OperationSeed {
  const minorUnitExponent = currencyExponent(choice.currencyCode);
  // Every weekday: a signup on Saturday or Sunday still owes a taking on the
  // first evening. The manager narrows the week under Settings → Operation.
  const seed: OperationSeed = {
    timeZone: choice.timeZone,
    workingDays: EVERY_DAY,
    currency: { code: choice.currencyCode, minorUnitExponent },
    defaultDailyTarget:
      (STARTING_DAILY_TARGET_MAJOR[choice.currencyCode] ?? OTHER_CURRENCY_DAILY_TARGET_MAJOR) *
      10 ** minorUnitExponent,
    defaultMaintenanceShare: 0,
  };
  assertValidOperationSeed(seed);
  return seed;
}
