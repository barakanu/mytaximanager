import type { ReactNode } from "react";
import type { Route } from "next";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { compactHidesDigits } from "@/components/domain/money";
import { useFleetTerms } from "@/lib/use-fleet-terms";
import { cn } from "@/lib/cn";
import { reportFormatter } from "@/lib/report-format";
import type { FigureTone } from "@/lib/quality";
import { HelpTip } from "@/components/ui/help-tip";
import { TextLink } from "@/components/ui/text-link";

/** The testid of a tile's link, beside the tile's own. */
function linkTestId(testId: string | undefined): string | undefined {
  return testId ? `${testId}-link` : undefined;
}

/**
 * One headline figure with its label.
 *
 * No box and no rule: the label, and the figure under it, set on the page.
 * Boxes went round every figure once, and a page of eight identical boxes
 * said nothing about which figure mattered; here the type says it. The one
 * figure a screen exists for (`emphasis`) is the largest thing on it; any
 * other is the size of a section's heading, semibold. The value is still
 * allowed to wrap between the digits and the currency: a figure clipped by its
 * own cell is worse than a currency on its own line.
 *
 * The label sits above the value, in plain sentence case: capitals spaced out
 * are a typographic habit, not something a reader in the sun can scan.
 *
 * `hint` is one short line under the figure — a comparison, a count. An
 * explanation of how the figure is computed goes in `help`, behind the "i"
 * beside the label, where it costs no height until it is wanted.
 *
 * `exact` is the amount behind a compact figure. "588,7 k FCFA" hides 588 650
 * from 588 700, and the `title` a `Money` carries needs a pointer to hover
 * with, which a phone has not got; the figure in full goes under the tile
 * instead, after the hint when there is one. Nothing is printed when the
 * compact form is already whole — a sum under a thousand francs compacts to
 * itself — so the line never repeats the figure above it.
 */
export function Stat({
  label,
  value,
  hint,
  help,
  exact,
  tone = "default",
  emphasis = false,
  span = 1,
  href,
  className,
  "data-testid": testId,
}: {
  label: ReactNode;
  value: ReactNode;
  /**
   * The screen the figure is read from, over the same period: the label
   * becomes the way there. A figure a reader cannot open is a figure they
   * have to take on trust.
   */
  href?: Route;
  hint?: ReactNode;
  /** How the figure is computed, folded behind an "i". */
  help?: ReactNode;
  /** The amount a compact `value` stands for, in minor units, printed in full under it. */
  exact?: number;
  tone?: FigureTone;
  /** The one figure the screen exists for: drawn at the largest size there is. */
  emphasis?: boolean;
  /** Both columns of the grid on a phone, for the tile that ends a row on its own. */
  span?: 1 | 2;
  className?: string;
  /** For the end-to-end suite, which finds a tile by what it is, not by its wording. */
  "data-testid"?: string;
}) {
  const locale = useLocale();
  const t = useTranslations();
  const { currency } = useFleetTerms();
  const money = reportFormatter({ locale, currency, format: useFormatter(), t });
  const exactLine =
    exact !== undefined && compactHidesDigits(exact, locale, currency)
      ? money.exact(exact)
      : undefined;
  return (
    <div
      // A grid of three rows — label, figure, note — that a `StatGrid` makes
      // its own (see there). Alone, the rows are as tall as what is in them.
      className={cn(
        "grid min-w-0 content-start",
        span === 2 && "col-span-2 lg:col-span-1",
        className,
      )}
      data-stat=""
      data-testid={testId}
    >
      {/* A `div`, not a `p`: the help control is a `details`, which a
          paragraph cannot hold (see `HelpTip`). Down against its figure when
          a neighbour's label runs to two lines. */}
      <div className="text-ink-muted self-end text-sm text-balance">
        {href ? (
          // In the line, not a box on it: under a finger a link among text is
          // a 44-pixel box, which made every linked label a row of its own
          // height and sent the "i" to a line below it. The link's padding
          // gives the finger its 44 pixels and the line stays a line: an
          // inline box is as tall as its font, eighteen pixels here and not
          // the line's twenty, so the padding is fourteen a side.
          <TextLink
            href={href}
            tone="quiet"
            className="pointer-coarse:inline pointer-coarse:py-3.5"
            data-testid={linkTestId(testId)}
          >
            {label}
          </TextLink>
        ) : (
          <span>{label}</span>
        )}
        {help ? <HelpTip>{help}</HelpTip> : null}
      </div>
      <p
        className={cn(
          // On the line of the figures beside it, whatever their size: the
          // screen's own figure is larger than its neighbours and stands on
          // their baseline.
          "figure mt-1 self-baseline [overflow-wrap:anywhere]",
          // One size on a phone and a desk alike: at 40 pixels a seven-digit
          // amount and its currency are 250 wide, inside a phone's column.
          emphasis ? "text-2xl" : "text-lg",
          tone === "default" && "text-ink",
          tone === "positive" && "text-positive",
          tone === "warning" && "text-warning",
          tone === "critical" && "text-critical",
        )}
      >
        {value}
      </p>
      {hint || exactLine ? (
        <p className="text-ink-faint mt-2 self-start text-xs">
          {hint ? <span className="block">{hint}</span> : null}
          {exactLine ? (
            <span className="block tabular-nums">
              {t("common.exactAmount", { amount: exactLine })}
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A figure inside a card, where the tile's own rule would be one too many.
 *
 * Toned the same way a `Stat` is, amber band included: the dashboard and the
 * performance screen draw the same completeness rate, and a `Figure` that
 * could not say "warning" made one of them round the amber band down to plain
 * ink while the other showed it.
 *
 * In a grid, its label and its figure are two rows of that grid (a subgrid):
 * the figures of a row stand on one line when one label of the row runs to
 * two — "Résultat d'exploitation" beside "Retour sur capital". The gap is
 * the grid's between one figure and the next, and none between a label and
 * its own figure. Anywhere else the two are simply one under the other.
 *
 * Which is why a cell of such a grid is a `Figure` and nothing around it: a
 * `div` holding a figure and a line of its own takes one row where its
 * neighbours take two. What goes under a figure is its `note`.
 */
export function Figure({
  label,
  value,
  help,
  note,
  tone = "default",
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  help?: ReactNode;
  /** One quiet line under the figure: what it is counted from, a breakdown. */
  note?: ReactNode;
  tone?: FigureTone;
  className?: string;
}) {
  return (
    <div
      className={cn("row-span-2 grid min-w-0 grid-rows-subgrid content-start gap-y-0", className)}
    >
      <div className="text-ink-faint self-end text-xs text-balance">
        <span>{label}</span>
        {help ? <HelpTip>{help}</HelpTip> : null}
      </div>
      <div className="min-w-0 self-start">
        <p
          className={cn(
            // A heading's size: the screen's one figure is drawn larger, and a
            // grid of figures that size was a page that shouted.
            "mt-1 text-lg font-semibold [overflow-wrap:anywhere] tabular-nums",
            tone === "default" && "text-ink",
            tone === "positive" && "text-positive",
            tone === "warning" && "text-warning",
            tone === "critical" && "text-critical",
          )}
        >
          {value}
        </p>
        {note ? <div className="text-ink-faint mt-1 text-xs">{note}</div> : null}
      </div>
    </div>
  );
}

/**
 * One fact of a record: what it is, then what it says.
 *
 * `Figure` for a number in a grid of numbers, `Fact` for the rest of a
 * record — the account the money moved through, a transfer reference, a
 * purpose — where `tabular-nums` and semibold would be wrong. The two look
 * alike on purpose; the difference is the markup, because a record's page is a
 * description list and a dashboard tile is not.
 *
 * A value printed with no label is only readable by somebody who already knows
 * the page's field order, which is not who a detail page is for.
 */
export function Fact({
  label,
  value,
  tone = "default",
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  tone?: "default" | "muted" | "struck";
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-ink-faint text-xs">{label}</dt>
      <dd
        className={cn(
          "mt-1 [overflow-wrap:anywhere]",
          tone === "default" && "text-ink font-semibold tabular-nums",
          tone === "muted" && "text-ink-muted text-sm",
          tone === "struck" && "text-ink-faint font-semibold tabular-nums line-through",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/** The description list a record's facts sit in: one column on a phone, two on a desk. */
export function FactList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("grid gap-x-6 gap-y-4 sm:grid-cols-2", className)}>{children}</dl>;
}
