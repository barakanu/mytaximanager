import type { ReactNode } from "react";
import type { Route } from "next";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";

/**
 * One step back and one step forward through a calendar: a day, a week, a
 * month.
 *
 * One control on the neutral wash, each arrow a finger wide. The day's screen drew
 * its two arrows far apart in a white panel that read as an empty field, and
 * the week and the statement drew a square alone under the title whenever
 * there was only one way to go. Here the pair is always the same shape, and
 * the end of the calendar is the half that is greyed: the control keeps its
 * width when the reader walks back from yesterday to today, and the greyed
 * arrow says where the calendar stops.
 *
 * Between the arrows, the period they step through, where the screen has no
 * other place that says it: the week's dates, the statement's month. Said
 * under the title as well, it was a second row for the same words, and its
 * width was what sent the header's button to a row of its own on a phone.
 * The day's screen passes none: its strip of the week, under the arrows, is
 * where the day is read.
 *
 * Links, so the control works before the client bundle has arrived. A stop
 * is not a link and is hidden from a reader who is read the page: there is
 * nothing there to follow.
 */

/** Where a half leads, and its name; no `href` at the end of the calendar. */
export interface Step {
  readonly href?: Route | undefined;
  readonly label: string;
  readonly testId: string;
}

export function StepLinks({
  previous,
  next,
  period,
}: {
  previous: Step;
  next: Step;
  /** What the arrows step through, written between them. */
  period?: ReactNode;
}) {
  return (
    <div className="rounded-control bg-fill inline-flex max-w-full">
      <StepHalf step={previous} rel="prev" icon="chevronLeft" className="rounded-l-control" />
      {period ? (
        // Wraps rather than runs out of a phone: a week across two years is
        // longer than the row, and the arrows grow with it.
        <span className="text-ink flex min-h-11 min-w-0 items-center px-2 py-1 text-center text-sm leading-tight font-medium text-balance tabular-nums">
          {period}
        </span>
      ) : null}
      <StepHalf step={next} rel="next" icon="chevronRight" className="rounded-r-control" />
    </div>
  );
}

/**
 * One half on its own, for a control that sets something of its own between
 * the two arrows — the day's strip of the week.
 */
export function StepHalf({
  step,
  rel,
  icon,
  className,
}: {
  step: Step;
  rel: "prev" | "next";
  icon: "chevronLeft" | "chevronRight";
  className: string;
}) {
  const shape = cn("inline-flex min-h-11 w-11 shrink-0 items-center justify-center", className);
  if (!step.href) {
    return (
      <span aria-hidden data-testid={`${step.testId}-stop`} className={cn(shape, "text-ink-faint")}>
        <Icon name={icon} size="1.25rem" className="opacity-50" />
      </span>
    );
  }
  return (
    <Link
      href={step.href}
      rel={rel}
      aria-label={step.label}
      title={step.label}
      data-testid={step.testId}
      className={cn(shape, "text-ink hover:bg-fill-strong active:bg-fill-strong transition-colors")}
    >
      <Icon name={icon} size="1.25rem" />
    </Link>
  );
}
