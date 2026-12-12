import { DomainRefusal } from "../errors";
import type { FixedRate } from "../operating-terms";
import { assertAmount } from "./amount";

/**
 * The peg as the `operations.pegScaled` column stores it.
 *
 * A rate such as 655.957 francs per euro is not money, but it is still a fact
 * that must read the same way every time, so it is held as an integer of
 * millionths from the terms to the column (`FixedRate.scaledRate`): a row and
 * a running process cannot disagree, and a float never enters.
 */
export function scaledPeg(rate: FixedRate): bigint {
  return BigInt(rate.scaledRate);
}

/** Millionths in one unit of a rate: the scale `FixedRate.scaledRate` is held at. */
const RATE_SCALE = 1_000_000;

/**
 * A rate as a person types it — `655,957` or `655.957`, spaces allowed as
 * thousands separators — read into millionths without a float: the digits
 * after the mark are padded, never multiplied. Null for anything that is not
 * a positive rate with at most six decimals.
 */
export function readRateInput(raw: string): number | null {
  const normalised = raw.trim().replace(/\s/g, "").replace(",", ".");
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(normalised);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? "").padEnd(6, "0"));
  const scaled = whole * RATE_SCALE + fraction;
  return Number.isSafeInteger(scaled) && scaled > 0 ? scaled : null;
}

/** A scaled rate written back as the digits a person typed: `655957000` is `655.957`. */
export function rateText(scaledRate: number): string {
  const whole = Math.floor(scaledRate / RATE_SCALE);
  let fraction = String(scaledRate % RATE_SCALE).padStart(6, "0");
  while (fraction.endsWith("0")) fraction = fraction.slice(0, -1);
  return fraction === "" ? String(whole) : `${whole}.${fraction}`;
}

/**
 * Operating-currency minor units for a foreign debit, at the peg.
 *
 * The rate is quoted per *major* foreign unit (`FixedRate.scaledRate`), so the
 * foreign subdivision and the millionths scale are divided out together. Half
 * up: a half-franc of remainder becomes a franc. Signed amounts are accepted
 * so a round-trip can prove the arithmetic; a contribution never sends one.
 */
export function foreignToOperating(foreignMinorUnits: number, rate: FixedRate): number {
  assertAmount(foreignMinorUnits, "foreignAmount", { signed: true });
  const scaledRate = BigInt(rate.scaledRate);
  if (scaledRate <= 0n) {
    throw new DomainRefusal("validation.pegRatePositive", "Peg rate must be positive");
  }
  const foreignDivisor = BigInt(10 ** rate.foreignMinorUnitExponent) * BigInt(RATE_SCALE);
  const sign = foreignMinorUnits < 0 ? -1n : 1n;
  const magnitude = BigInt(Math.abs(foreignMinorUnits));
  return Number(sign * ((magnitude * scaledRate + foreignDivisor / 2n) / foreignDivisor));
}

/**
 * Foreign minor units for an operating amount, at the peg.
 *
 * The reverse of `foreignToOperating`. Rounding to the foreign currency's
 * smallest unit can drift by up to half a foreign minor unit when converted
 * back — that is the arithmetic of a coarser unit, not a defect, and why a
 * franc amount is never recomputed from its euro counterpart on the books.
 */
export function operatingToForeign(operatingMinorUnits: number, rate: FixedRate): number {
  assertAmount(operatingMinorUnits, "amount", { signed: true });
  const scaledRate = BigInt(rate.scaledRate);
  if (scaledRate <= 0n) {
    throw new DomainRefusal("validation.pegRatePositive", "Peg rate must be positive");
  }
  const foreignMultiplier = BigInt(10 ** rate.foreignMinorUnitExponent) * BigInt(RATE_SCALE);
  const sign = operatingMinorUnits < 0 ? -1n : 1n;
  const magnitude = BigInt(Math.abs(operatingMinorUnits));
  return Number(sign * ((magnitude * foreignMultiplier + scaledRate / 2n) / scaledRate));
}

/**
 * How far an operating amount may sit from the peg conversion of its foreign
 * debit and still be the same transfer: half a foreign minor unit, rounded up
 * (at most four francs for the CFA peg to the euro).
 */
export function pegDriftBound(rate: FixedRate): number {
  return Math.max(1, Math.ceil(foreignToOperating(1, rate) / 2));
}

/**
 * Whether a foreign debit and an operating amount name the same transfer at
 * the peg, within `pegDriftBound`. Used by the contribution form to warn when
 * the two figures a person typed cannot be the same money.
 */
export function amountsAgreeAtPeg(
  foreignMinorUnits: number,
  operatingMinorUnits: number,
  rate: FixedRate,
): boolean {
  return (
    Math.abs(foreignToOperating(foreignMinorUnits, rate) - operatingMinorUnits) <=
    pegDriftBound(rate)
  );
}
