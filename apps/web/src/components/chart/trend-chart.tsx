import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { CHART_INK, SERIES } from "./tokens";
import { isTrendEmpty, type TrendPoint } from "./trend-points";
import { EmptyState } from "@/components/ui/page";

/**
 * Collected amounts along a period against the target: week by week, or by
 * month, quarter or year over a longer one — the report says which, see
 * `trend-points.ts`.
 *
 * One series of bars and one reference rule, rather than two series: the target
 * is not a second measurement to compare, it is the line the bars are meant to
 * reach. Drawing it as a rule keeps a single scale and a single meaning per
 * mark — and avoids the two-axis chart that would otherwise be tempting.
 *
 * Laid out in HTML rather than in SVG. The previous version stretched a
 * 100×44 viewBox to the width of the card, which silently scaled the corner
 * radius and the bar gaps by a different factor on every screen, and left the
 * chart with no scale at all: twelve blue bars and no way to tell whether the
 * tallest was fifty thousand or five hundred. Percentage heights inside a grid
 * cost no JavaScript, distort nothing, and let the axis carry real figures.
 *
 * The axis carries figures and no currency; the caption says the currency
 * once. Three "588,7 k FCFA" a few pixels apart made the axis column wider than
 * its numbers and wrapped the long ones on a phone.
 *
 * The same numbers are also rendered as a table for a screen reader, because a
 * picture of a trend is not a reading of one. The figure takes its name from
 * that table's caption: the legend is the `figcaption`, and a figure whose
 * caption reads "Encaissé, Objectif ajusté, Montants en FCFA" was announced
 * as exactly that, with the title reaching only whoever found the table.
 */

/** Where the horizontal rules sit, as a share of the peak. */
const GRID = [1, 0.5, 0] as const;

/**
 * Most labels printed under the bars. Beyond it every second or third bar is
 * labelled, counted back from the latest, which is always named: a label
 * truncated to "8 s…" names nothing, and the table below reads every one.
 */
const MOST_LABELS = 8;

export function TrendChart({
  title,
  points,
  emptyLabel,
  targetLabel,
  actualLabel,
  currencyLabel,
  periodLabel,
  formatValue,
  formatAxis,
}: {
  /** What the chart is of, for the reader of the table: the card's own title. */
  title: string;
  points: readonly TrendPoint[];
  emptyLabel: ReactNode;
  targetLabel: string;
  actualLabel: string;
  /** Says the currency once, in the caption, for an axis that carries none. */
  currencyLabel: string;
  /** Column heading for the table alternative. */
  periodLabel: string;
  /** The full amount, currency included, for the table. */
  formatValue: (amount: number) => string;
  /** The figure alone, for the axis. */
  formatAxis: (amount: number) => string;
}) {
  const captionId = useId();
  if (isTrendEmpty(points)) {
    return <EmptyState compact title={emptyLabel} className="py-8" />;
  }

  const peak = Math.max(...points.map((point) => Math.max(point.actual, point.target)), 1);
  const labelStep = Math.ceil(points.length / MOST_LABELS);
  // Half as many on a phone, whose width holds four labels at 12px, not eight.
  const phoneLabelStep = labelStep * 2;
  const share = (value: number) => `${Math.min(100, (value / peak) * 100)}%`;

  return (
    <figure className="m-0 flex flex-col gap-3" aria-labelledby={captionId}>
      {/* Identity never rests on colour alone: both marks are named here. */}
      <figcaption className="text-ink-faint flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden
            className="inline-block size-2.5 rounded-full"
            style={{ background: SERIES.actual }}
          />
          {actualLabel}
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden
            className="inline-block h-0.5 w-4 rounded-full"
            style={{ background: CHART_INK.reference }}
          />
          {targetLabel}
        </span>
        <span className="ml-auto">{currencyLabel}</span>
      </figcaption>

      <div aria-hidden className="flex gap-3">
        {/* 12px, as every label in the application: at 10px the scale was the
            first thing lost on a phone held in the sun. */}
        <div className="text-ink-faint flex h-40 w-12 shrink-0 flex-col justify-between text-right text-xs whitespace-nowrap tabular-nums sm:w-14">
          {GRID.map((level) => (
            <span
              key={level}
              className="-translate-y-1/2 first:translate-y-0 last:-translate-y-full"
            >
              {formatAxis(Math.round(peak * level))}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative h-40">
            {GRID.map((level) => (
              <span
                key={level}
                className="absolute inset-x-0 h-px"
                style={{ bottom: `${level * 100}%`, background: CHART_INK.grid }}
              />
            ))}

            <div className="absolute inset-0 flex items-end gap-[2px]">
              {points.map((point) => (
                <div key={point.start} className="relative flex h-full flex-1 items-end">
                  <div
                    className="rounded-t-tag w-full"
                    style={{ height: share(point.actual), background: SERIES.actual }}
                  />
                  <span
                    className="absolute inset-x-0 h-0.5 rounded-full"
                    style={{ bottom: share(point.target), background: CHART_INK.reference }}
                  />
                </div>
              ))}
            </div>
          </div>

          <div
            className="text-ink-faint relative mt-2 h-4 text-xs whitespace-nowrap tabular-nums"
            data-testid="trend-labels"
          >
            {points.map((point, index) => {
              const fromLast = points.length - 1 - index;
              if (fromLast % labelStep !== 0) return null;
              // Centred under its bar, except at either end, where a centred
              // label would hang past the chart.
              const last = index === points.length - 1;
              const first = index === 0 && !last;
              return (
                <span
                  key={point.start}
                  className={cn(
                    "absolute top-0 whitespace-nowrap",
                    last ? "-translate-x-full" : first ? undefined : "-translate-x-1/2",
                    fromLast % phoneLabelStep !== 0 && "max-sm:invisible",
                  )}
                  style={{
                    left: last
                      ? "100%"
                      : first
                        ? "0%"
                        : `${((index + 0.5) / points.length) * 100}%`,
                  }}
                >
                  {point.label}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      {/* The reading of the chart, for anyone the picture does not reach. */}
      <table className="sr-only">
        <caption id={captionId}>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{periodLabel}</th>
            <th scope="col">{actualLabel}</th>
            <th scope="col">{targetLabel}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.start}>
              <th scope="row">{point.label}</th>
              <td>{formatValue(point.actual)}</td>
              <td>{formatValue(point.target)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
