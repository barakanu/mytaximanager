/**
 * Money.
 *
 * One rule underpins everything here: **an amount is always a whole number of
 * minor units** of the operating currency. Francs for the CFA franc, yen for
 * the yen, centavos for the real. No amount anywhere in the system is a
 * fraction, so no amount can drift by a rounding error nobody notices.
 *
 * Which currency that is, and whether it even has a subunit, comes from the
 * operation's terms. This module holds the rule and the exact conversions;
 * `format.ts` writes an amount for a reader, `input.ts` reads one typed.
 */

import { DomainRefusal } from "../errors";

export interface CurrencyTerms {
  /** ISO 4217 code, used for formatting: BRL, JPY, EUR. */
  readonly code: string;
  /**
   * Digits after the decimal point in the currency's own notation: 0 for the
   * CFA franc and the yen, 2 for the real and the euro.
   *
   * Amounts are always stored as whole minor units — francs, centavos, yen —
   * so no amount anywhere in the system is ever a fraction.
   */
  readonly minorUnitExponent: number;
}

/**
 * Largest amount the application will accept.
 *
 * Not a business rule but a guard: far above anything a motorcycle fleet
 * handles in a day, and low enough that a slipped keystroke is caught at entry
 * instead of an hour later in a balance. The columns are `int4`, whose own
 * ceiling (2 147 483 647) is the database's last word; this one speaks first.
 */
export const MAX_PLAUSIBLE_AMOUNT = 1_000_000_000;

/** What an amount may be besides a whole number of minor units. */
interface AmountRule {
  /** Zero refused too: a movement of nothing is not a movement. */
  readonly positive?: boolean;
  /**
   * Either side of zero, at any size: a ledger line, a balance, a total. Only
   * the whole-number rule applies — the sign and the size are the arithmetic's.
   */
  readonly signed?: boolean;
}

/**
 * Asserts a value is a usable amount and returns it.
 *
 * By default a finite, non-negative whole number no larger than
 * `MAX_PLAUSIBLE_AMOUNT`; `positive` refuses zero as well, `signed` accepts
 * any whole number. Every ledger draft passes through here, so the rule holds
 * where lines are shaped, not only where a form was parsed.
 */
export function assertAmount(value: number, field = "amount", rule: AmountRule = {}): number {
  if (!Number.isSafeInteger(value)) {
    throw new DomainRefusal(
      "validation.amountInteger",
      `${field} must be a whole number of minor units (received: ${value})`,
    );
  }
  if (rule.signed) return value;
  if (rule.positive && value <= 0) {
    throw new DomainRefusal(
      "validation.amountPositive",
      `${field} must be greater than zero (received: ${value})`,
    );
  }
  if (value < 0) {
    throw new DomainRefusal(
      "validation.amountNonNegative",
      `${field} cannot be negative (received: ${value})`,
    );
  }
  if (value > MAX_PLAUSIBLE_AMOUNT) {
    throw new DomainRefusal("validation.amountTooLarge", `${field} is implausibly large`);
  }
  return value;
}

/** Minor units expressed in the currency's major unit, for display. */
export function toMajorUnits(minorUnits: number, currency: CurrencyTerms): number {
  return minorUnits / 10 ** currency.minorUnitExponent;
}

/**
 * A major-unit figure already written as digits (`"4.35"`, `"-80"`), stored as
 * minor units by placing the decimal point — no floating-point product.
 *
 * The shape (spaces, a comma, a trailing mark) is the caller's to refuse
 * before this; here the digits are whole, a fraction, and an optional sign.
 */
export function fromMajorDigits(normalised: string, currency: CurrencyTerms): number {
  const negative = normalised.startsWith("-");
  const unsigned = negative ? normalised.slice(1) : normalised;
  const mark = unsigned.indexOf(".");
  const whole = mark === -1 ? unsigned : unsigned.slice(0, mark);
  const fraction = mark === -1 ? "" : unsigned.slice(mark + 1);
  if (whole === "" || !/^\d+$/.test(whole) || (fraction !== "" && !/^\d+$/.test(fraction))) {
    throw new DomainRefusal(
      "validation.amountInteger",
      `Not an amount in ${currency.code}: ${normalised}`,
    );
  }
  if (fraction.length > currency.minorUnitExponent) {
    throw new DomainRefusal(
      "validation.amountInteger",
      `Amount has more fraction digits than ${currency.code} allows`,
    );
  }
  const minor = Number(`${whole}${fraction.padEnd(currency.minorUnitExponent, "0")}`);
  // `-0` typed is nothing, not a negative nothing: no amount is a negative zero.
  return assertAmount(negative && minor !== 0 ? -minor : minor);
}

/**
 * Minor units as an exact decimal string in the currency's own notation.
 *
 * For an export, where the reader is a spreadsheet rather than a person. It
 * divides with integers and pads with zeroes rather than going through a
 * floating-point value: `toMajorUnits` is fine for a screen, but a column of
 * figures printed as `1e-7` or `8.100000000000001` is a column somebody has to
 * check by hand.
 */
export function toMajorString(minorUnits: number, currency: CurrencyTerms): string {
  assertAmount(minorUnits, "An exported amount", { signed: true });
  const exponent = currency.minorUnitExponent;
  const sign = minorUnits < 0 ? "-" : "";
  const digits = String(Math.abs(minorUnits));

  if (exponent === 0) return `${sign}${digits}`;

  const padded = digits.padStart(exponent + 1, "0");
  const whole = padded.slice(0, padded.length - exponent);
  const fraction = padded.slice(padded.length - exponent);
  return `${sign}${whole}.${fraction}`;
}
