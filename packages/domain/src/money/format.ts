/**
 * An amount written for a reader, in their language, in the operating
 * currency. The grouping and the symbol come from `Intl`; the currency itself
 * comes from the fleet's terms, never from the source locale. This is the one
 * module of the money code that touches `Intl`.
 */

import { type CurrencyTerms, toMajorUnits } from "./amount";

export interface MoneyFormatOptions {
  readonly compact?: boolean | undefined;
  readonly signed?: boolean | undefined;
}

/**
 * Formatters already built, by everything that shapes one. Building an
 * `Intl.NumberFormat` loads locale data; a statement formats hundreds of
 * amounts in a handful of shapes, so each shape is built once per process.
 */
const formatters = new Map<string, Intl.NumberFormat>();

function moneyFormatter(
  major: number,
  currency: CurrencyTerms,
  locale: string,
  options: MoneyFormatOptions,
): Intl.NumberFormat {
  const compact = Boolean(options.compact) && Math.abs(major) >= 1000;
  const signed = Boolean(options.signed);
  const shape = [locale, currency.code, currency.minorUnitExponent, compact, signed].join("|");
  let formatter = formatters.get(shape);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currency.code,
      currencyDisplay: "narrowSymbol",
      notation: compact ? "compact" : "standard",
      compactDisplay: "short",
      signDisplay: signed ? "exceptZero" : "auto",
      minimumFractionDigits: compact ? 0 : currency.minorUnitExponent,
      maximumFractionDigits: compact ? 1 : currency.minorUnitExponent,
    });
    formatters.set(shape, formatter);
  }
  return formatter;
}

/**
 * The amount to write, in major units. A zero is written without a sign:
 * `Intl` keeps the sign of a negative zero, which is what a caller gets by
 * negating a sum of nothing — the dashboard's line for the fleet's own costs,
 * in a period with none, read "-0 FCFA".
 */
function majorUnitsToWrite(minorUnits: number, currency: CurrencyTerms): number {
  const major = toMajorUnits(minorUnits, currency);
  return major === 0 ? 0 : major;
}

/**
 * The minus sign, not the hyphen `Intl` writes for one in most languages. The
 * hyphen is a third narrower than the plus and sits lower, so a column of
 * "+544 000" over "-469 000" did not read as one column of signed figures;
 * both faces draw the minus at the plus's width.
 */
const MINUS = "\u2212";

/** What a part of a formatted amount writes: its own text, the sign excepted. */
function partText(part: Intl.NumberFormatPart): string {
  return part.type === "minusSign" ? MINUS : part.value;
}

/**
 * Formats minor units for a reader, in their language, in the operating
 * currency. The grouping and the symbol come from `Intl`; the currency itself
 * comes from the fleet's terms, never from the source locale.
 */
export function formatMoney(
  minorUnits: number,
  currency: CurrencyTerms,
  locale: string,
  options: MoneyFormatOptions = {},
): string {
  const major = majorUnitsToWrite(minorUnits, currency);
  return moneyFormatter(major, currency, locale, options)
    .formatToParts(major)
    .map(partText)
    .join("");
}

/**
 * One unbreakable run of a formatted amount: the figure, or the currency.
 *
 * `gap` says a space stood before this run in the locale's own rendering —
 * the one place a line may break. A screen that draws each run without
 * wrapping and joins them on `gap` shows "1 208 000" over its currency where
 * the column is narrow, never a currency broken in the middle of its letters.
 */
export interface MoneyRun {
  readonly kind: "figure" | "currency";
  readonly text: string;
  readonly gap: boolean;
}

/**
 * The same amount as {@link formatMoney} writes it, split into the runs a
 * screen may break a line between.
 *
 * Everything but the currency and the whitespace touching it stays in the
 * figure exactly as `Intl` wrote it: a sign, the grouping, a compact suffix.
 * Joining the runs back on their gaps gives the formatted string, with the
 * one no-break space that separated the currency turned into a plain one.
 */
export function formatMoneyRuns(
  minorUnits: number,
  currency: CurrencyTerms,
  locale: string,
  options: MoneyFormatOptions = {},
): readonly MoneyRun[] {
  const major = majorUnitsToWrite(minorUnits, currency);
  const parts = moneyFormatter(major, currency, locale, options).formatToParts(major);
  const runs: MoneyRun[] = [];
  let figure = "";
  let gapBeforeFigure = false;

  const closeFigure = () => {
    if (figure === "") return;
    runs.push({ kind: "figure", text: figure, gap: gapBeforeFigure });
    figure = "";
    gapBeforeFigure = false;
  };

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (!part) continue;
    if (part.type === "currency") {
      const before = parts[index - 1];
      const gap = before?.type === "literal" && /^\s+$/.test(before.value);
      // A whitespace literal that led into the currency was swallowed into
      // the figure a step ago; take it back out.
      if (gap) figure = figure.replace(/\s+$/, "");
      closeFigure();
      runs.push({ kind: "currency", text: part.value, gap });
      continue;
    }
    const after = parts[index - 1];
    if (part.type === "literal" && /^\s+$/.test(part.value) && after?.type === "currency") {
      // The whitespace that follows a leading currency: a gap on the figure.
      gapBeforeFigure = true;
      continue;
    }
    figure += partText(part);
  }
  closeFigure();
  return runs;
}
