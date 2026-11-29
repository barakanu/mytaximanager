import { Fragment } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  formatMoney,
  formatMoneyRuns,
  type CurrencyTerms,
  type MoneyFormatOptions,
  type MoneyRun,
} from "@mtm/domain";
import { cn } from "@/lib/cn";
import { useFleetTerms } from "@/lib/use-fleet-terms";
import { reportFormatter } from "@/lib/report-format";

/**
 * Renders an amount in the operating currency.
 *
 * The figure is stored as minor units; the reader's locale decides grouping
 * and where the symbol sits. The currency is the fleet's stored one, held for
 * the request (`useFleetTerms`), so there is nothing to pass down a tree.
 *
 * The figure and the currency are drawn as two runs that never wrap inside
 * themselves, joined on the one space the locale put between them. A tile too
 * narrow for "1 208 000 FCFA" then shows the currency on its own line, where
 * it used to show "FCF" over "A".
 *
 * A compact figure carries the exact one as its `title`, and — because a
 * phone shows no `title` — as text a screen reader hears: "588,7 k FCFA"
 * hides 588 650 from 588 700, and a partner comparing two screens needs to
 * see it. A tile that wants the exact figure visible prints it in its hint
 * (`Stat exact`).
 *
 * `fit` is compact where the figure shares a phone's width with others and
 * exact from `lg` up, where the same card is wide enough for the franc: one
 * figure, drawn twice, only one ever displayed or read.
 *
 * `bare` drops the currency run: for a grid whose head names the currency
 * once, where "6 000 FCFA" five times a row is a wall. The week grid used to
 * build these digits itself from `toMajorUnits` and `format.number`, which
 * was a second rounding path beside this one; the digits here are the ones
 * `formatMoney` writes, with the currency left off.
 *
 * No `"use client"`. That matters more than it looks: a cashbook page carries
 * two of these per line and a hundred lines, and a client component is a
 * reference in the payload plus a hydration for each one. Rendered on the
 * server they are text. Client components may still import this — the module
 * simply follows whoever renders it.
 */
export function Money({
  amount,
  compact = false,
  fit = false,
  signed = false,
  bare = false,
  className,
}: {
  amount: number;
  compact?: boolean;
  /** Compact below `lg`, exact from `lg` up. */
  fit?: boolean;
  /**
   * Shows a leading + on positive amounts, for ledger movements. The sign is
   * the direction, in the row's own ink: a list of movements coloured green
   * and red line by line was a column of colour where the figures should be.
   */
  signed?: boolean;
  /** The digits alone, for a table whose header names the currency. */
  bare?: boolean;
  className?: string | undefined;
}) {
  const locale = useLocale();
  const { currency } = useFleetTerms();
  if (fit) {
    // One figure for a reader: the exact one, which is also what a wide
    // screen shows; the compact one is a drawing for a narrow screen.
    return (
      <>
        <Runs
          amount={amount}
          currency={currency}
          locale={locale}
          options={{ compact: true, signed }}
          bare={bare}
          decorative
          className={cn("lg:hidden", className)}
        />
        <Runs
          amount={amount}
          currency={currency}
          locale={locale}
          options={{ signed }}
          bare={bare}
          className={cn("sr-only lg:not-sr-only", className)}
        />
      </>
    );
  }
  return (
    <Runs
      amount={amount}
      currency={currency}
      locale={locale}
      options={{ compact, signed }}
      bare={bare}
      className={className}
    />
  );
}

/**
 * The operating currency's own name as an amount writes it — "FCFA" — for
 * the head of a column whose amounts are written bare.
 */
export function CurrencyName() {
  const locale = useLocale();
  const { currency } = useFleetTerms();
  return (
    formatMoneyRuns(0, currency, locale).find((run) => run.kind === "currency")?.text ??
    currency.code
  );
}

/**
 * Renders an amount in the currency it was actually sent in.
 *
 * A partner abroad sends euros; the books record what arrived in the operating
 * currency, and the transfer row keeps what left, with its own currency and
 * its own minor-unit exponent. Showing it needs that row rather than the
 * fleet's terms, so unlike `Money` this one is told which currency it is
 * speaking.
 */
export function ForeignMoney({
  amount,
  currency,
  className,
}: {
  amount: number;
  currency: { readonly code: string; readonly minorUnitExponent: number };
  className?: string | undefined;
}) {
  const locale = useLocale();
  return <Runs amount={amount} currency={currency} locale={locale} className={className} />;
}

/**
 * Whether the compact form of an amount drops digits the exact form shows.
 *
 * The one rule for it: a compact `Money` carries the exact figure for a
 * reader when this is true, and a `Stat` prints it under the tile. A sum
 * under a thousand francs compacts to itself, and repeating it would say the
 * same figure twice.
 */
export function compactHidesDigits(
  amount: number,
  locale: string,
  currency: CurrencyTerms,
): boolean {
  return (
    formatMoney(amount, currency, locale, { compact: true }) !==
    formatMoney(amount, currency, locale)
  );
}

/** The runs a rendering keeps: all of them, or the figure alone with no gap left before it. */
function keptRuns(
  amount: number,
  currency: CurrencyTerms,
  locale: string,
  options: MoneyFormatOptions,
  bare: boolean,
): readonly MoneyRun[] {
  const runs = formatMoneyRuns(amount, currency, locale, options);
  if (!bare) return runs;
  return runs.filter((run) => run.kind === "figure").map((run) => ({ ...run, gap: false }));
}

function textOf(runs: readonly MoneyRun[]): string {
  return runs.map((run) => `${run.gap ? " " : ""}${run.text}`).join("");
}

function Runs({
  amount,
  currency,
  locale,
  options = {},
  bare = false,
  decorative = false,
  className,
}: {
  amount: number;
  currency: CurrencyTerms;
  locale: string;
  options?: MoneyFormatOptions;
  bare?: boolean;
  /** A drawing beside another rendering of the same figure that a reader hears instead. */
  decorative?: boolean;
  className?: string | undefined;
}) {
  const runs = keptRuns(amount, currency, locale, options, bare);
  // The exact figure, formatted the same way but for the compaction — only
  // when the compaction hid something, so a sum under a thousand francs
  // carries no duplicate for a reader to hear twice.
  const hidesDigits = options.compact === true && compactHidesDigits(amount, locale, currency);
  const exact = hidesDigits
    ? textOf(keptRuns(amount, currency, locale, { signed: options.signed }, bare))
    : undefined;
  // The runs are hidden from a reader when something else says the figure
  // for them: the exact digits beside a compact figure, or the exact
  // rendering beside a decorative one. No wrapper around the runs — a
  // struck-through or coloured figure is styled on this span, and a test
  // reads the style off the smallest element holding the whole figure.
  const spoken = !(decorative || hidesDigits);
  return (
    <span
      className={cn("tabular-nums", className)}
      title={hidesDigits ? exact : undefined}
      aria-hidden={decorative || undefined}
    >
      {runs.map((run, index) => (
        // Keyed by position: the runs are one value's rendering, never reordered.
        <Fragment key={`${run.kind}-${index}`}>
          {/* The space stays outside the run, where the line may break. The
              kind is on the run so a headline figure (`.figure` in
              `globals.css`) can draw the currency smaller than the digits. */}
          {run.gap ? " " : null}
          <span
            className="whitespace-nowrap"
            data-run={run.kind}
            aria-hidden={spoken ? undefined : true}
          >
            {run.text}
          </span>
        </Fragment>
      ))}
      {/* The digits the compact figure dropped, for whoever cannot hover. */}
      {hidesDigits && !decorative ? <span className="sr-only">{exact}</span> : null}
    </span>
  );
}

/**
 * Renders a percentage, or a dash when there is nothing to divide by.
 *
 * Worded by the report formatter, as every percentage in a report is, so a
 * rate in a tile and the same rate in a sentence round and sign alike.
 */
export function Percent({
  value,
  signed = false,
  className,
}: {
  value: number | null;
  /** A change: "+3,2 %", "−1 %". */
  signed?: boolean;
  className?: string | undefined;
}) {
  const format = useFormatter();
  const t = useTranslations();
  const locale = useLocale();
  const { currency } = useFleetTerms();
  if (value === null) {
    return (
      <span className={cn("text-ink-faint", className)}>
        <span aria-hidden>{t("common.noValue")}</span>
        <span className="sr-only">{t("units.notApplicable")}</span>
      </span>
    );
  }
  const report = reportFormatter({ locale, currency, format, t });
  return (
    <span className={cn("tabular-nums", className)}>
      {signed ? report.signedPercent(value) : report.percent(value)}
    </span>
  );
}
