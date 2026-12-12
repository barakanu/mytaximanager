import { DEFAULT_LOCALE } from "@mtm/platform/i18n";
import { type MoneyFormatOptions, OPERATION, formatMoney } from "@mtm/domain";

/**
 * An amount as the screens write it, built with the function they render
 * with: the check is then on the figure, not on one spelling of the fleet's
 * currency or of an ICU version's grouping. In the currency the suite's
 * database was seeded with: `OPERATION`'s, which no spec changes.
 */
export function money(amount: number, options: MoneyFormatOptions = {}): string {
  return formatMoney(amount, OPERATION.currency, DEFAULT_LOCALE, options);
}

/**
 * A figure read off a screen, as a pattern that finds it again elsewhere,
 * whatever separates its thousands and whatever currency follows it.
 */
export function figurePattern(text: string): RegExp {
  const digits = text.replace(/\D/g, "");
  // Build `\s?` between thousands groups without a nested quantifier regex.
  const parts: string[] = [];
  for (let index = digits.length; index > 0; index -= 3) {
    parts.unshift(digits.slice(Math.max(0, index - 3), index));
  }
  const grouped = parts.join("\\s?");
  return new RegExp(`(^|\\D)${grouped}(\\D|$)`);
}
