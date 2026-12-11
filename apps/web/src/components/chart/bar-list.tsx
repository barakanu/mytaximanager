import type { ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";
import { cn } from "@/lib/cn";
import { CHART_INK, SERIES } from "./tokens";
import { EmptyState } from "@/components/ui/page";

/**
 * A ranked list of magnitudes.
 *
 * Horizontal bars because the labels are words, not dates: words read
 * left-to-right and need the room. Values are printed next to every bar, so the
 * chart never depends on comparing lengths by eye, and no hover layer is needed
 * to read a figure.
 *
 * Rendered as plain markup rather than through a charting library: it costs no
 * JavaScript, works with no network, and a screen reader walks it as a list.
 *
 * A row with an `href` is a link to what it is about — the expenses of that
 * category, the debts screen — so the chart is also the way in to the detail.
 */

export interface BarDatum {
  readonly key: string;
  readonly label: ReactNode;
  readonly value: number;
  readonly display: ReactNode;
  readonly meta?: ReactNode;
  /** Overrides the list's colour for one row — an overdue debt, say. */
  readonly colour?: string;
  /** Turns the whole row into a link to whatever the row is about. */
  readonly href?: Route;
  /** Marks the row whose detail is on screen — the filter in force. */
  readonly current?: boolean;
  /** The row's element id, so another screen can link to this line of the list. */
  readonly anchor?: string;
}

export function BarList({
  data,
  colour = SERIES.actual,
  emptyLabel,
  className,
}: {
  data: readonly BarDatum[];
  colour?: string;
  emptyLabel: ReactNode;
  className?: string;
}) {
  if (data.length === 0) {
    return <EmptyState compact title={emptyLabel} className="py-8" />;
  }

  // Scaled against the largest value, not the total: the question these answer
  // is "which is biggest", not "what share of the whole".
  const peak = Math.max(...data.map((datum) => Math.abs(datum.value)), 1);

  return (
    <ul className={cn("flex flex-col gap-4", className)}>
      {data.map((datum) => {
        const content = (
          <>
            <span className="text-ink-muted truncate text-sm">{datum.label}</span>
            <span className="text-ink text-sm font-medium tabular-nums">{datum.display}</span>
            <div
              className="col-span-2 h-2 overflow-hidden rounded-full"
              style={{ background: CHART_INK.track }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  // A floor of 2%, so a small but non-zero value still draws
                  // something: a bar of no width reads as "none", which is a
                  // different claim.
                  width: `${Math.max(2, (Math.abs(datum.value) / peak) * 100)}%`,
                  background: datum.colour ?? colour,
                }}
              />
            </div>
            {datum.meta ? (
              <span className="text-ink-faint col-span-2 text-xs">{datum.meta}</span>
            ) : null}
          </>
        );
        const grid = "grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-2";
        return (
          <li
            key={datum.key}
            id={datum.anchor}
            className={cn(datum.href ? undefined : grid, datum.anchor && "scroll-mt-20")}
          >
            {datum.href ? (
              <Link
                href={datum.href}
                aria-current={datum.current ? "true" : undefined}
                className={cn(
                  grid,
                  // A label and its bar come to 42px; a finger gets the other two.
                  "rounded-control hover:bg-fill focus-visible:ring-accent -mx-2 px-2 py-1 outline-none focus-visible:ring-2 pointer-coarse:py-1.5",
                  datum.current && "bg-fill-strong",
                )}
              >
                {content}
              </Link>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ul>
  );
}
