import type { ReactNode } from "react";
import type { Route } from "next";
import { cn } from "@/lib/cn";
import type { FigureTone } from "@/lib/quality";
import { HelpTip } from "@/components/ui/help-tip";
import { TextLink } from "@/components/ui/text-link";

/**
 * Sums read down a column, the way a cash book adds them up.
 *
 * A label at the margin, its amount at the right edge, the change against the
 * period before in a narrow column beside it, and the sum they come to under
 * the one line drawn in the table, larger and heavier than the lines it adds
 * up. The lines themselves are set apart by space, not rules. Tiles side by side wrote "1,2 M FCFA" and then "Exactement
 * 1 155 000 FCFA" under it, and a sentence of comparison under that: the
 * figure said twice and its context once per figure. Here every amount is
 * exact — a line has the width a tile did not — the currency is named once,
 * in the amount column's head, and so is what the change is measured against.
 *
 * A table, because it is one: a reader's software announces a row's label
 * with its amount and the column each sits in.
 */
export function Tally({
  head,
  caption,
  footnote,
  children,
  className,
  testId,
}: {
  /**
   * The column heads. `amount` names the unit ("FCFA"); `change`, when the
   * rows carry one, what it is measured against ("vs 12 semaines avant").
   */
  head: { readonly label: ReactNode; readonly amount: ReactNode; readonly change?: ReactNode };
  /** What the table adds up, for a reader's software; not drawn. */
  caption?: ReactNode;
  /** One line under the sum: what the change column is measured against, once. */
  footnote?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const table = (
    <table
      className={cn("w-full border-collapse text-left text-sm", footnote ? undefined : className)}
      data-testid={testId}
      data-change={head.change === undefined ? undefined : ""}
    >
      {caption ? <caption className="sr-only">{caption}</caption> : null}
      <thead>
        <tr className="text-ink-faint text-xs">
          {/* The rows' names need no visible head: the section's title says
              what they are. A reader's software still hears one. */}
          <th scope="col" className="pb-2 font-normal">
            <span className="sr-only">{head.label}</span>
          </th>
          <th scope="col" className="pb-2 pl-3 text-right font-normal">
            {head.amount}
          </th>
          {head.change === undefined ? null : (
            <th scope="col" className="w-24 pb-2 pl-3 text-right font-normal sm:w-28">
              {head.change}
            </th>
          )}
        </tr>
      </thead>
      {children}
    </table>
  );
  if (!footnote) return table;
  return (
    <div className={className}>
      {table}
      <p className="text-ink-faint mt-2 text-xs">{footnote}</p>
    </div>
  );
}

/** The rows of a tally, before its total. */
export function TallyBody({ children }: { children: ReactNode }) {
  return <tbody>{children}</tbody>;
}

const AMOUNT_TONE: Record<FigureTone, string> = {
  default: "text-ink",
  positive: "text-positive",
  warning: "text-warning",
  critical: "text-critical",
};

interface LineProps {
  label: ReactNode;
  amount: ReactNode;
  change?: ReactNode;
  /** A second line under the label: what the figure is made of, or the one thing to know about it. */
  note?: ReactNode;
  help?: ReactNode;
  /** The screen the figure is read from: the label is its link. */
  href?: Route;
  tone?: FigureTone;
  /** The tally has a change column: an empty cell keeps the row's shape when this one has none. */
  withChange?: boolean;
  testId?: string;
}

/** One line of a tally, its label in the quiet ink. */
export function TallyRow(props: LineProps) {
  return <Line {...props} total={false} />;
}

/**
 * What the lines come to: under the line a sum is drawn under, and a size
 * larger than the lines it adds up.
 */
export function TallyTotal(props: LineProps) {
  return (
    <tfoot>
      <Line {...props} total />
    </tfoot>
  );
}

function Line({
  label,
  amount,
  change,
  note,
  help,
  href,
  tone = "default",
  withChange = false,
  testId,
  total,
}: LineProps & { total: boolean }) {
  return (
    <tr
      className={cn("align-baseline", total && "border-line-strong border-t")}
      data-testid={testId}
    >
      <th
        scope="row"
        className={cn(
          "pr-2",
          total ? "text-ink pt-3 pb-2 font-semibold" : "text-ink-muted py-2 font-normal",
        )}
      >
        <Label label={label} help={help} href={href} testId={testId} />
        {note ? (
          <span className="text-ink-faint mt-1 block text-xs font-normal">{note}</span>
        ) : null}
      </th>
      <td
        className={cn(
          "pl-3 text-right whitespace-nowrap tabular-nums",
          total ? "pt-3 pb-2 text-lg font-semibold" : "py-2 text-base font-medium",
          AMOUNT_TONE[tone],
        )}
      >
        {amount}
      </td>
      {withChange || change !== undefined ? (
        <td
          className={cn("pl-3 text-right text-xs whitespace-nowrap", total ? "pt-3 pb-2" : "py-2")}
        >
          {change}
        </td>
      ) : null}
    </tr>
  );
}

function Label({
  label,
  help,
  href,
  testId,
}: {
  label: ReactNode;
  help?: ReactNode;
  href?: Route | undefined;
  testId?: string | undefined;
}) {
  return (
    // Inline, so the "i" follows the label's last word (`HelpTip`).
    <span>
      {href ? (
        <TextLink
          href={href}
          tone="quiet"
          className="pointer-coarse:inline pointer-coarse:py-3.5"
          data-testid={testId ? `${testId}-link` : undefined}
        >
          {label}
        </TextLink>
      ) : (
        label
      )}
      {help ? <HelpTip>{help}</HelpTip> : null}
    </span>
  );
}
