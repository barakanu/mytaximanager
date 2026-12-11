import { changeAgainst, formatMoney, formatMoneyRuns, type CurrencyTerms } from "@mtm/domain";

/**
 * The formatters a report page needs, made once.
 *
 * `compact()` was written nine times, `signedMoney` / `signedPercent` /
 * `percent` / `versus` three times each, across the dashboard, the week, the
 * statement, the performance and the capital screens — and the copies had
 * begun to differ in their fraction digits. One object, built from the
 * request's locale, the fleet's currency and the two formatters next-intl
 * provides, so every report rounds and signs the same way.
 *
 * Money is never computed here: the amounts arrive as integer minor units and
 * leave as text; `changeAgainst` in the domain decides whether a change is a
 * percentage or a difference.
 */

/**
 * What next-intl's `format.number` offers, as far as a report uses it.
 *
 * Exactly the two options passed below, not `Intl.NumberFormatOptions`:
 * next-intl types its own options more tightly than `Intl` does, and a
 * parameter declared as the wider type cannot take the narrower formatter.
 */
export interface NumberFormatter {
  number: (
    value: number,
    options?: { maximumFractionDigits?: number; signDisplay?: "exceptZero" },
  ) => string;
}

/** A translator for the one unit key a report prints. */
export type PercentTranslator = (key: "units.percent", values: { value: string }) => string;

export interface ReportFormatter {
  /** "588,7 k FCFA": for a tile beside other tiles. */
  readonly compact: (minorUnits: number) => string;
  /** "588 650 FCFA": for a hint, a table, a sentence. */
  readonly exact: (minorUnits: number) => string;
  /** "588 650": exact, where the column or the section names the currency once. */
  readonly figure: (minorUnits: number) => string;
  /** "+12 000 FCFA", exact: a change in money. */
  readonly signed: (minorUnits: number) => string;
  /** "96,1 %". */
  readonly percent: (value: number) => string;
  /** "+3,2 %", "−1 %", "0 %": the minus sign, never a hyphen. */
  readonly signedPercent: (value: number) => string;
  /**
   * The change against a previous figure, as text: a percentage where there
   * was something to divide by, the difference in money otherwise — and in
   * money always for a figure that can cross zero (a result). The difference
   * is exact: it stands in a tally's change column, beside exact amounts, and
   * "+522,4 k FCFA" there was the one compact figure of the sum. `undefined`
   * when there is nothing to compare with.
   */
  readonly change: (
    current: number,
    before: number | undefined | null,
    options?: { crossesZero?: boolean },
  ) => string | undefined;
}

export function reportFormatter({
  locale,
  currency,
  format,
  t,
}: {
  locale: string;
  currency: CurrencyTerms;
  format: NumberFormatter;
  t: PercentTranslator;
}): ReportFormatter {
  // The minus sign, as `formatMoney` writes it, not the hyphen most
  // languages' number formats put before a negative figure.
  const number = (value: number, signed: boolean) =>
    format
      .number(value, { maximumFractionDigits: 1, ...(signed ? { signDisplay: "exceptZero" } : {}) })
      .replace(/-(?=\d)/, "\u2212");
  const percent = (value: number) => t("units.percent", { value: number(value, false) });
  const signedPercent = (value: number) => t("units.percent", { value: number(value, true) });
  const signed = (amount: number) => formatMoney(amount, currency, locale, { signed: true });
  return {
    compact: (amount) => formatMoney(amount, currency, locale, { compact: true }),
    exact: (amount) => formatMoney(amount, currency, locale),
    figure: (amount) =>
      formatMoneyRuns(amount, currency, locale)
        .filter((run) => run.kind === "figure")
        .map((run) => run.text)
        .join(""),
    signed,
    percent,
    signedPercent,
    change: (current, before, { crossesZero = false } = {}) => {
      if (before === undefined || before === null) return undefined;
      const change = changeAgainst(current, before, { crossesZero });
      return change.as === "difference" ? signed(change.minorUnits) : signedPercent(change.percent);
    },
  };
}
