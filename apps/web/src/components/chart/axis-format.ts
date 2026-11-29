import { formatMoneyRuns, toMajorUnits, type CurrencyTerms } from "@mtm/domain";

/**
 * The currency as the figures on the page write it — "FCFA", "R$", "¥" — for
 * the one place a chart says it. Read off `formatMoneyRuns` rather than off the
 * code, so the caption and the tiles name the same thing the same way.
 */
export function currencyName(currency: CurrencyTerms, locale: string): string {
  const run = formatMoneyRuns(0, currency, locale).find((part) => part.kind === "currency");
  return run?.text ?? currency.code;
}

/**
 * A figure on a chart's axis: the amount in major units, compact past a
 * thousand, and no currency.
 *
 * The axis of a money chart is three figures a few pixels apart. Each one
 * carrying "FCFA" made the column twice as wide as its numbers and broke the
 * long ones across two lines on a phone; the currency is said once, in the
 * caption. The same compact notation as `formatMoney` uses, so "588,7 k" on the
 * axis and "588,7 k FCFA" on the tile are the same reading of the same number.
 */
export function formatAxisValue(
  minorUnits: number,
  currency: CurrencyTerms,
  locale: string,
): string {
  const major = toMajorUnits(minorUnits, currency);
  const compact = Math.abs(major) >= 1000;
  return new Intl.NumberFormat(locale, {
    notation: compact ? "compact" : "standard",
    compactDisplay: "short",
    minimumFractionDigits: 0,
    maximumFractionDigits: compact ? 1 : currency.minorUnitExponent,
  }).format(major);
}
