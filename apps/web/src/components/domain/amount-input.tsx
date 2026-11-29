import { type ComponentProps, useId } from "react";
import { useLocale } from "next-intl";
import { formatMoneyRuns, toMajorString, type CurrencyTerms } from "@mtm/domain";
import { Input } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * A field for an amount in the currency's major units.
 *
 * Stored amounts are always minor units. The field shows what a person writes
 * on a receipt: whole francs or yen, reais and euros with two decimals — and
 * says which currency, in the corner, so "6000" is never a figure in nothing.
 *
 * The glyph is `aria-hidden` (decorative next to the digits); a visually
 * hidden copy of it names the currency for assistive technology through
 * `aria-describedby`, joined to whatever the labelled field already describes.
 *
 * A text field with a numeric keypad, not `type="number"`. The number input
 * changes a focused value when a laptop's wheel scrolls past it, refuses
 * "6 000" typed with the grouping a receipt uses, and shows no unit. The
 * parser on both sides (`readMajorInput`) reads what people write, spaces and
 * comma included; the keypad is the only thing a number input gave that a
 * field wants, and `inputMode` gives it.
 *
 * Defaults to the operating currency. Pass another currency for a pegged
 * foreign amount (partners sending euros into a franc ledger).
 */
export function AmountInput({
  defaultMinor,
  currency: typedIn,
  className,
  "aria-describedby": describedBy,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "step" | "inputMode"> & {
  defaultMinor?: number | undefined;
  currency?: CurrencyTerms;
}) {
  const locale = useLocale();
  const fleet = useFleetTerms();
  const currency = typedIn ?? fleet.currency;
  const currencyId = useId();
  const symbol = formatMoneyRuns(0, currency, locale).find((run) => run.kind === "currency");
  const exponent = currency.minorUnitExponent;
  const described =
    [describedBy, symbol ? currencyId : null].filter(Boolean).join(" ") || undefined;
  return (
    <span className="relative block">
      <Input
        type="text"
        inputMode={exponent === 0 ? "numeric" : "decimal"}
        autoComplete="off"
        enterKeyHint="done"
        className={cn("pr-16", className)}
        {...(defaultMinor === undefined
          ? {}
          : { defaultValue: toMajorString(defaultMinor, currency) })}
        {...props}
        aria-describedby={described}
      />
      {symbol ? (
        <>
          <span id={currencyId} className="sr-only">
            {symbol.text}
          </span>
          <span
            aria-hidden
            className="text-ink-faint pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm"
          >
            {symbol.text}
          </span>
        </>
      ) : null}
    </span>
  );
}
