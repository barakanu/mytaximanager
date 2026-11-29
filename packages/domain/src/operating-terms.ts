/**
 * How one operation works.
 *
 * Everything here differs from one fleet to the next. One fleet collects a
 * currency with no subunit, pegged to the euro, Monday to Friday; one collects
 * centavos six days a week; one collects yen, which like the first has no
 * subunit in daily use. None of that is a fact about the software, so none of
 * it is written into the rules — only into the seed a deployment chooses.
 *
 * These terms are loaded once for a deployment and passed to the functions that
 * depend on them. Passing rather than importing is deliberate: it is what lets
 * a test prove the rules hold in one country as easily as in another.
 */

import { DomainRefusal, type RuleBreach, refuseFirst } from "./errors";
import { type CurrencyTerms, assertAmount } from "./money/amount";

/** 0 = Sunday … 6 = Saturday, matching `Date.prototype.getUTCDay`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * A fixed conversion between the operating currency and the one partners send
 * money in.
 *
 * Only for currencies genuinely pegged by agreement, such as the CFA franc to
 * the euro. A floating pair has no fixed rate and must not pretend to: leave
 * this unset and record the amount received, which is what the transfer
 * operator quotes anyway.
 */
export interface FixedRate {
  /** ISO 4217 code of the currency the money is sent in. */
  readonly foreignCode: string;
  /**
   * Operating-currency minor units per one *major* unit of the foreign
   * currency, in millionths: an integer, like every other figure in the terms.
   * 1 EUR = 655.957 CFA francs is `655_957_000`.
   */
  readonly scaledRate: number;
  /** Digits after the decimal point of the foreign currency. */
  readonly foreignMinorUnitExponent: number;
}

/**
 * The terms a running deployment reads. The working week is not one of them:
 * it is dated and stored (`working_weeks`, read through `expectation.ts`), so
 * a change of week from the screens never needs a build.
 */
export interface OperatingTerms {
  /** IANA identifier. The working day is always this zone's calendar day. */
  readonly timeZone: string;
  readonly currency: CurrencyTerms;
  /** Applied to a new motorcycle unless someone says otherwise. */
  readonly defaultDailyTarget: number;
  /**
   * Share of a full day set aside for upkeep; the rest feeds the cash box.
   *
   * Set to zero for an operation that does not keep a separate maintenance
   * fund — the second account then simply stays empty.
   */
  readonly defaultMaintenanceShare: number;
  readonly fixedRate?: FixedRate;
}

/**
 * What a new deployment starts from: its operating terms, and the week its
 * first `working_weeks` row is written from (provisioning). Read nowhere
 * else: once a database has a week, the week is the screens'.
 */
export interface OperationSeed extends OperatingTerms {
  /**
   * Days a driver owes the day's takings, in the first week. The days left
   * out are the driver's. Which ones they are is an arrangement between
   * people, not a property of a fleet.
   */
  readonly workingDays: readonly Weekday[];
}

/**
 * A structural term no fleet could run on: an unknown zone, no working day, a
 * currency that is not one.
 *
 * Found at boot, in the compiled seed or a row edited by hand, these stop the
 * process from starting; nobody reading a page can correct one then. They say
 * so with the key every unexpected failure shows. Settings refuses the same
 * terms before they are stored, each on its own field
 * (`operatingStructureBreaches`), and the two defaults with their own keys.
 */
function misconfigured(message: string): DomainRefusal {
  return new DomainRefusal("errors.INTERNAL", message);
}

/**
 * The currency a partner's money is sent in from abroad, when the operation is
 * pegged to one; null when it is pegged to nothing. A form that reads a
 * foreign amount, and the page that shows one, read it from the stored terms.
 */
export function foreignCurrencyOf(terms: OperatingTerms): CurrencyTerms | null {
  return terms.fixedRate
    ? {
        code: terms.fixedRate.foreignCode,
        minorUnitExponent: terms.fixedRate.foreignMinorUnitExponent,
      }
    : null;
}

/** Whether a zone is one the runtime knows by its IANA identifier. */
function isKnownTimeZone(timeZone: string): boolean {
  if (timeZone.trim() === "") return false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The most digits after the decimal point any currency in use has (ISO 4217). */
export const MAX_MINOR_UNIT_EXPONENT = 4;

const CURRENCY_CODE = /^[A-Z]{3}$/;

/**
 * What a time zone, a currency and a peg typed into Settings break, each on
 * the field it is about: the form shows them in place, and the writer refuses
 * on the first. The same rules `assertValidOperatingTerms` holds a deployment
 * to at boot, spoken to a person.
 */
export function operatingStructureBreaches(terms: {
  readonly timeZone: string;
  readonly currency: CurrencyTerms;
  readonly fixedRate: FixedRate | null;
}): RuleBreach[] {
  const breaches: RuleBreach[] = [];
  if (!isKnownTimeZone(terms.timeZone)) {
    breaches.push({
      field: "timeZone",
      messageKey: "validation.timeZoneUnknown",
      message: `Unknown time zone "${terms.timeZone}"`,
    });
  }
  const exponentOk = (value: number) =>
    Number.isInteger(value) && value >= 0 && value <= MAX_MINOR_UNIT_EXPONENT;
  if (!CURRENCY_CODE.test(terms.currency.code)) {
    breaches.push({
      field: "currencyCode",
      messageKey: "validation.currencyCodeFormat",
      message: `"${terms.currency.code}" is not an ISO 4217 currency code`,
    });
  }
  if (!exponentOk(terms.currency.minorUnitExponent)) {
    breaches.push({
      field: "minorUnitExponent",
      messageKey: "validation.minorUnitExponent",
      message: "The minor unit exponent must be a whole number from 0 to 4",
    });
  }
  if (terms.fixedRate) {
    const { foreignCode, foreignMinorUnitExponent, scaledRate } = terms.fixedRate;
    if (!CURRENCY_CODE.test(foreignCode)) {
      breaches.push({
        field: "foreignCurrencyCode",
        messageKey: "validation.currencyCodeFormat",
        message: `"${foreignCode}" is not an ISO 4217 currency code`,
      });
    } else if (foreignCode === terms.currency.code) {
      breaches.push({
        field: "foreignCurrencyCode",
        messageKey: "validation.pegSameCurrency",
        message: "A fixed rate must convert between two different currencies",
      });
    }
    if (!exponentOk(foreignMinorUnitExponent)) {
      breaches.push({
        field: "foreignMinorUnitExponent",
        messageKey: "validation.minorUnitExponent",
        message: "The minor unit exponent must be a whole number from 0 to 4",
      });
    }
    if (!Number.isSafeInteger(scaledRate) || scaledRate <= 0) {
      breaches.push({
        field: "pegRate",
        messageKey: "validation.pegRatePositive",
        message: "A fixed rate must be above zero",
      });
    }
  }
  return breaches;
}

/**
 * What a daily target and the maintenance share taken from it break.
 *
 * The share is set aside from a full day, so it stays below the day itself: a
 * share equal to the target would leave the cash box nothing from the best day
 * a motorcycle can have. Stated once for a motorcycle's own figures, for the
 * defaults a new one inherits, and for the terms a deployment starts with.
 */
export function maintenanceShareBreaches(figures: {
  readonly dailyTarget: number;
  readonly maintenanceShare: number;
}): RuleBreach[] {
  return figures.maintenanceShare < figures.dailyTarget
    ? []
    : [
        {
          field: "maintenanceShare",
          messageKey: "validation.maintenanceShareTooHigh",
          message: "The maintenance share must stay below the daily target.",
        },
      ];
}

/**
 * Checks that a set of terms describes an operation that can actually run.
 *
 * Called when a deployment starts rather than when a figure is first computed:
 * a misconfigured fleet should refuse to boot, not produce quiet nonsense for a
 * week.
 */
export function assertValidOperatingTerms(terms: OperatingTerms): void {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: terms.timeZone });
  } catch {
    throw misconfigured(
      `Unknown time zone "${terms.timeZone}". Use an IANA identifier such as Europe/Paris.`,
    );
  }

  if (!/^[A-Z]{3}$/.test(terms.currency.code)) {
    throw misconfigured(`"${terms.currency.code}" is not an ISO 4217 currency code.`);
  }
  if (!Number.isInteger(terms.currency.minorUnitExponent) || terms.currency.minorUnitExponent < 0) {
    throw misconfigured("The minor unit exponent must be zero or a whole number.");
  }

  assertAmount(terms.defaultDailyTarget, "The default daily target", { positive: true });
  assertAmount(terms.defaultMaintenanceShare, "The default maintenance share");
  refuseFirst(
    maintenanceShareBreaches({
      dailyTarget: terms.defaultDailyTarget,
      maintenanceShare: terms.defaultMaintenanceShare,
    }),
  );

  if (terms.fixedRate) {
    const { scaledRate } = terms.fixedRate;
    if (!Number.isSafeInteger(scaledRate) || scaledRate <= 0) {
      throw misconfigured("A fixed rate must be a whole number of millionths, above zero.");
    }
    if (terms.fixedRate.foreignCode === terms.currency.code) {
      throw misconfigured("A fixed rate must convert between two different currencies.");
    }
  }
}

/**
 * Checks a seed as a deployment starts from it: its terms, and a first week
 * that owes something. A week with no DUE day asks for no takings at all, which
 * the screens may choose later but a new deployment never means.
 */
export function assertValidOperationSeed(seed: OperationSeed): void {
  assertValidOperatingTerms(seed);
  if (seed.workingDays.length === 0) {
    throw misconfigured("At least one working day is required, otherwise no revenue is ever due.");
  }
  if (new Set(seed.workingDays).size !== seed.workingDays.length) {
    throw misconfigured("A working day is listed more than once.");
  }
}

/**
 * A seed with another first week, when `days` names its due weekdays
 * (`0,1,2,3,4,5,6`; 0 = Sunday), as the `SEED_WORKING_DAYS` variable does: for
 * a fixture that must not depend on the weekday it runs on — the end-to-end
 * suite records "today", whatever day that is. The seed alone when `days` is
 * empty. Only a database with no week yet reads it: after that, the week is
 * the screens'.
 */
export function withSeedWorkingDays(seed: OperationSeed, days: string | undefined): OperationSeed {
  if (!days) return seed;
  const workingDays = days.split(",").map((day) => Number(day.trim()));
  if (workingDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw misconfigured(`Working days are weekdays from 0 to 6, not "${days}".`);
  }
  const overridden = { ...seed, workingDays: workingDays as Weekday[] };
  assertValidOperationSeed(overridden);
  return overridden;
}

export const MONDAY_TO_FRIDAY: readonly Weekday[] = [1, 2, 3, 4, 5];
export const MONDAY_TO_SATURDAY: readonly Weekday[] = [1, 2, 3, 4, 5, 6];
export const EVERY_DAY: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

/**
 * Worked examples, not a closed list.
 *
 * They exist so a new deployment can start from something recognisable and
 * because they are the fixtures the test suite uses to prove the rules do not
 * quietly assume one country.
 */
export const EXAMPLE_TERMS = {
  /**
   * A five-day week, a currency with no subunit, and a peg to the euro.
   * `Etc/GMT-1` is UTC+1 with no daylight saving and no city name — a fixture
   * zone, not a place of business.
   */
  pegged: {
    timeZone: "Etc/GMT-1",
    workingDays: MONDAY_TO_FRIDAY,
    currency: { code: "XAF", minorUnitExponent: 0 },
    defaultDailyTarget: 6000,
    defaultMaintenanceShare: 1000,
    // Pegged by monetary agreement, not by a market: 1 EUR = 655.957 XAF.
    fixedRate: { foreignCode: "EUR", scaledRate: 655_957_000, foreignMinorUnitExponent: 2 },
  },
  /** A six-day week and a currency with centavos. */
  saoPaulo: {
    timeZone: "America/Sao_Paulo",
    workingDays: MONDAY_TO_SATURDAY,
    currency: { code: "BRL", minorUnitExponent: 2 },
    defaultDailyTarget: 8000,
    defaultMaintenanceShare: 1500,
  },
  /** No subunit, like the CFA franc, but a different zone and no peg. */
  osaka: {
    timeZone: "Asia/Tokyo",
    workingDays: MONDAY_TO_SATURDAY,
    currency: { code: "JPY", minorUnitExponent: 0 },
    defaultDailyTarget: 8000,
    defaultMaintenanceShare: 1000,
  },
  /** A fleet that keeps no separate maintenance fund. */
  marseille: {
    timeZone: "Europe/Paris",
    workingDays: MONDAY_TO_FRIDAY,
    currency: { code: "EUR", minorUnitExponent: 2 },
    defaultDailyTarget: 6000,
    defaultMaintenanceShare: 0,
  },
} as const satisfies Record<string, OperationSeed>;
