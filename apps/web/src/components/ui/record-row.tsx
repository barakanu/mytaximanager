import type { ReactNode } from "react";
import type { Route } from "next";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";

/**
 * A list of records, each row a way into the record's own page.
 *
 * The lists used to carry every correction inline — a photograph, a supplier
 * to add, a void, a history — and twenty rows ran to four screens on a phone
 * before the twenty-first was reached. A row now says what the record is and
 * what it moved, and opens the page where everything else about it lives.
 *
 * One component for every list of money, so an expense, a contribution and a
 * debt are read and opened the same way. The whole row is the link, 56 pixels
 * tall, with a chevron saying so where there is no hover to say it.
 */
export function RecordList({
  children,
  className,
  label,
  testId,
}: {
  children: ReactNode;
  className?: string | undefined;
  /** Names the list for a reader who arrives inside it. */
  label?: string | undefined;
  testId?: string | undefined;
}) {
  return (
    <ul
      aria-label={label}
      data-testid={testId}
      className={cn(
        "rounded-panel bg-surface-1 shadow-panel divide-line flex flex-col divide-y",
        className,
      )}
    >
      {children}
    </ul>
  );
}

/**
 * The day a list of movements is written under.
 *
 * A cash book writes the date once and lists what happened under it; the
 * rows carry what moved, not when. This is that date: the day on the left,
 * and on the right what it vouches for — in the journal, the balance at the
 * end of that day — set off from the rows by the space above it and its
 * weight.
 *
 * A heading, so a reader moving by headings lands on a day; `level` follows
 * the section the list sits in.
 */
export function RecordDay({
  label,
  aside,
  level = 3,
  testId,
}: {
  label: ReactNode;
  /** What the rule carries, right-aligned: a balance, a count. */
  aside?: ReactNode;
  level?: 3 | 4;
  testId?: string | undefined;
}) {
  const Heading = level === 3 ? "h3" : "h4";
  return (
    <li
      data-testid={testId}
      className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-4 pb-2"
    >
      <Heading className="text-ink text-sm font-semibold">{label}</Heading>
      {aside ? <span className="text-ink-muted text-xs tabular-nums">{aside}</span> : null}
    </li>
  );
}

export function RecordRow({
  href,
  title,
  meta,
  amount,
  badge,
  leading,
  action,
  stackBadge = false,
  muted = false,
  testId,
  className,
}: {
  /** Where the row opens; a row without one is read and not followed. */
  href?: Route | undefined;
  title: ReactNode;
  /** The second line: a date, a category, who it was with. */
  meta?: ReactNode;
  /** What it moved, right-aligned. */
  amount?: ReactNode;
  /** A state beside the amount: late, voided, on this device. */
  badge?: ReactNode;
  /** An icon or a mark before the title. */
  leading?: ReactNode;
  /**
   * The one thing that can be done to the record from the list — a task's
   * "done" — rendered beside the link, never inside it: a button inside an
   * anchor is two controls under one finger, and whichever the browser picks
   * is the wrong one half the time. The link stays the row; the action is its
   * sibling, 44 pixels wide at the row's end.
   */
  action?: ReactNode;
  /**
   * Puts the badge under the meta on a phone, beside the amount on a wider
   * screen. For a row whose title is the record — a task — rather than a
   * category with a figure: a badge, a chevron and an action side by side
   * left "Réparation frein ar…" of a title a thumb was meant to read.
   */
  stackBadge?: boolean;
  /** A voided or archived record: struck through and dimmed. */
  muted?: boolean;
  testId?: string | undefined;
  className?: string | undefined;
}) {
  const body = (
    <>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1">
        {/* Two lines before it is cut, as the line under it: on a phone one
            line beside an amount left a lender "Emprunt — Tontine d…" and a
            count the first two words of its reason. */}
        <span
          className={cn(
            "line-clamp-2 text-base [overflow-wrap:anywhere]",
            muted ? "text-ink-faint line-through" : "text-ink",
          )}
        >
          {title}
        </span>
        {meta ? (
          // Two lines before it is cut: beside an amount, a phone left the
          // second line of an advance "Avance en cours · …" — the part cut
          // was the motorcycle and the date the row is opened for. A word
          // longer than the line — a reference with no space in it — breaks
          // where it must, or it ran out of the row with no ellipsis.
          <span className="text-ink-faint mt-1 line-clamp-2 text-sm [overflow-wrap:anywhere]">
            {meta}
          </span>
        ) : null}
        {badge && stackBadge ? <span className="mt-2 block sm:hidden">{badge}</span> : null}
      </span>
      {badge ? (
        <span className={cn("shrink-0", stackBadge && "hidden sm:inline")}>{badge}</span>
      ) : null}
      {amount !== undefined ? (
        <span
          className={cn(
            "shrink-0 text-right text-base font-medium tabular-nums",
            muted ? "text-ink-faint line-through" : "text-ink",
          )}
        >
          {amount}
        </span>
      ) : null}
      {href ? (
        <Icon name="chevronRight" size="1.1rem" className="text-ink-faint -mr-1 shrink-0" />
      ) : null}
    </>
  );

  const shape = cn("flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-3", className);

  return (
    <li data-testid={testId} className="flex items-stretch">
      {href ? (
        <Link
          href={href}
          // Not prefetched: a list page carries up to a hundred rows, and each
          // prefetch is a server render of the shell and the record's loading
          // screen — forty such requests on opening the cash book, for rows
          // most readers never open. The navigation keeps its prefetch; a
          // row's page loads on the tap.
          prefetch={false}
          className={cn(
            shape,
            "hover:bg-fill focus-visible:ring-accent-strong rounded-[inherit] transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset",
          )}
        >
          {body}
        </Link>
      ) : (
        <div className={shape}>{body}</div>
      )}
      {action ? <div className="flex shrink-0 items-center pr-2">{action}</div> : null}
    </li>
  );
}
