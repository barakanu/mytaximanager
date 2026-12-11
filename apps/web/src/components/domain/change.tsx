import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { reportFormatter } from "@/lib/report-format";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * How a figure moved against the period before: "+23,7 %", or the difference
 * in money where a percentage would mislead (a base near nothing, a result
 * that crosses zero — `changeAgainst`).
 *
 * Coloured by whether the move is good news, which is the figure's to say:
 * takings up is good, expenses up is not. The arrow says which way in shape
 * as well as in colour; the sign is in the words a reader's software hears.
 * Nothing at all when there is nothing to compare with.
 */
export function Change({
  current,
  before,
  good,
  crossesZero = false,
  className,
}: {
  current: number;
  before: number | null | undefined;
  /** Which way is good news for this figure. */
  good: "up" | "down";
  /** A figure that can cross zero is compared in money, never in percent. */
  crossesZero?: boolean;
  className?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { currency } = useFleetTerms();
  const text = reportFormatter({ locale, currency, format: useFormatter(), t }).change(
    current,
    before,
    { crossesZero },
  );
  // Nothing then and nothing now is not a change worth a column.
  if (text === undefined || before === null || before === undefined) return null;
  if (current === 0 && before === 0) return null;
  const direction = current > before ? "up" : current < before ? "down" : null;
  const tone = direction === null ? "flat" : direction === good ? "good" : "bad";
  return (
    <span
      className={cn(
        "inline-flex items-center justify-end gap-1 font-medium whitespace-nowrap tabular-nums",
        tone === "good" && "text-positive",
        tone === "bad" && "text-critical",
        tone === "flat" && "text-ink-faint",
        className,
      )}
      data-change={tone}
    >
      {direction ? (
        <Icon name={direction === "up" ? "arrowUp" : "arrowDown"} size="0.95em" aria-hidden />
      ) : null}
      {text}
    </span>
  );
}
