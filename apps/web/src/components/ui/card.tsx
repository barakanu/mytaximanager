import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { HelpTip } from "@/components/ui/help-tip";

/**
 * A panel holding one subject.
 *
 * A card is a thing on the page — a list, a form, a motorcycle's day — and
 * not a way of grouping text: a panel told from the page by its ground alone,
 * with no frame drawn round it and no shadow, because nothing here floats.
 * Figures that only need a label sit on the page, in a `Stat`, instead.
 *
 * The heading level is a prop rather than a fixed `h2`, because a card nested
 * inside a section of a page is a level deeper than one sitting directly under
 * the page title, and a document whose headings skip levels cannot be navigated
 * by anyone using them to navigate.
 */

export function Card({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn("rounded-panel bg-surface-1 shadow-panel flex flex-col", className)}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  description,
  help,
  action,
  level = 2,
  className,
}: {
  title: ReactNode;
  /** One short line under the title. How the figures are computed goes in `help`. */
  description?: ReactNode;
  /** An explanation folded behind an "i" beside the title, as a `Stat` folds its own. */
  help?: ReactNode;
  /** Sits opposite the title: a filter, a status, a link to the detail. */
  action?: ReactNode;
  level?: 2 | 3;
  className?: string;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <header
      className={cn(
        "flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-4 pt-4 sm:px-6 sm:pt-6",
        className,
      )}
    >
      {/* Half the line at least, so a long badge wraps under the title rather
          than beside a title squeezed to one word. */}
      <div className="min-w-[50%] flex-1">
        {/* The help control sits after the heading, not in it: a heading
            holding a `details` names itself "Title Explanation" and is not
            valid HTML. The heading is drawn inline so the two are one line
            of text (see `HelpTip`). */}
        <div className="text-balance">
          <Heading className="text-ink inline text-base font-semibold">{title}</Heading>
          {help ? <HelpTip>{help}</HelpTip> : null}
        </div>
        {description ? (
          <p className="text-ink-faint mt-1 max-w-prose text-sm">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </header>
  );
}

export function CardBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("p-4 sm:p-6", className)} {...props} />;
}

/** A strip along the bottom, under a hairline: exports, paging, a total. */
export function CardFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("border-line border-t px-4 py-3 sm:px-6", className)} {...props} />;
}
