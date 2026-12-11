import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { addDays, businessDayToDate, type BusinessDay } from "@mtm/domain";
import type { WeekStripDay } from "@mtm/services";
import { Icon } from "@/components/ui/icon";
import { StepHalf, StepLinks, type Step } from "@/components/ui/step-links";
import { cn } from "@/lib/cn";
import { dayHref } from "@/lib/routes";

/**
 * The week the day on screen belongs to, one cell per working day — and one
 * for the day on screen when the week makes nothing due on it, drawn without
 * a mark, so today is always somewhere in the strip.
 *
 * The question a manager asks on opening the screen after a day away is not
 * "what is today's total" but "which day did I miss". The catch-up list
 * further down answers it for three weeks; this answers it for the week in
 * hand, above the first card, in a glance: a green mark is a day done, an
 * amber count is a day half done, a grey dot a day untouched. Each cell is
 * the day's own link, so the answer and the way to fix it are one tap.
 *
 * A day after the fleet's today is drawn but inert: nothing can be recorded
 * on it, and the server refuses it anyway. A day nothing was in service on
 * keeps its cell, empty, so the strip is always the shape of a week.
 *
 * The day's two arrows are the strip's two ends: the step to the day before
 * and to the day after, one box with the week between them. They used to be
 * a row of their own above the strip — a second control for the same thing,
 * the first card pushed a row further down a phone. Forward stops at the
 * fleet's today, backward at the activity's first day; a stop is greyed, not
 * removed, so the box keeps its shape.
 */

export async function WeekStrip({
  days,
  current,
  today,
  start,
}: {
  /** Each day with its state, which the service reads against the fleet's today. */
  days: readonly WeekStripDay[];
  /** The day on screen, drawn as the current cell. */
  current: BusinessDay;
  /** The fleet's today: the step forward stops there. */
  today: BusinessDay;
  /** The activity's first day: the step back stops there. */
  start: BusinessDay;
}): Promise<React.ReactElement> {
  const t = await getTranslations("today");
  const common = await getTranslations("common");
  const format = await getFormatter();

  const before = addDays(current, -1);
  const after = addDays(current, 1);
  // Finger-sized: a day skipped by a thumb that missed is a day recorded
  // under the wrong date.
  const previous: Step = {
    href: before >= start ? dayHref(before) : undefined,
    label: t("previousDay"),
    testId: "day-previous",
  };
  const next: Step = {
    href: after <= today ? dayHref(after) : undefined,
    label: t("nextDay"),
    testId: "day-next",
  };
  // No working day this week to draw: the arrows alone.
  if (days.length === 0) return <StepLinks previous={previous} next={next} />;

  return (
    <nav aria-label={t("weekStrip")} data-testid="week-strip" className="flex items-stretch gap-1">
      <StepHalf step={previous} rel="prev" icon="chevronLeft" className="rounded-control" />
      {/* The week: one column per working day, no rule between them, the day
          on screen on the neutral wash. */}
      <ol
        className="grid min-w-0 flex-1 gap-1"
        style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
      >
        {days.map((entry) => {
          const { state } = entry;
          const date = businessDayToDate(entry.day);
          const isCurrent = entry.day === current;
          const status = !entry.owed
            ? t("dayNotOwed")
            : state === "COMPLETE"
              ? t("dayComplete")
              : state === "PARTIAL"
                ? t("dayPartial", { done: entry.recorded, total: entry.expected })
                : t("dayEmpty");

          const body = (
            <>
              <span className="text-xs leading-none">{format.dateTime(date, "weekdayShort")}</span>
              <span className="text-lg font-semibold tabular-nums">
                {format.dateTime(date, "dayOfMonth")}
              </span>
              {/* The mark says the state in colour and in shape both; the
                  words are for whoever is read the page. */}
              <span className="flex h-4 items-center" aria-hidden>
                {!entry.owed ? null : state === "COMPLETE" ? (
                  <Icon name="check" size="0.9rem" className="text-positive" />
                ) : state === "PARTIAL" ? (
                  <span className="text-warning text-xs leading-none font-medium tabular-nums">
                    {entry.recorded}
                    {common("over")}
                    {entry.expected}
                  </span>
                ) : (
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      state === "FUTURE" ? "bg-line" : "bg-ink-faint/60",
                    )}
                  />
                )}
              </span>
              <span className="sr-only">{status}</span>
            </>
          );

          const shape = cn(
            "rounded-control flex h-full min-h-16 flex-col items-center justify-center gap-1 px-1 py-2",
            isCurrent ? "bg-fill-strong text-ink" : "text-ink-muted",
          );

          return (
            <li key={entry.day} data-state={state.toLowerCase()}>
              {state === "FUTURE" ? (
                <div className={cn(shape, "text-ink-faint")} aria-disabled>
                  {body}
                </div>
              ) : (
                <Link
                  href={dayHref(entry.day)}
                  aria-current={isCurrent ? "page" : undefined}
                  className={cn(
                    shape,
                    "hover:bg-fill focus-visible:ring-accent transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset",
                  )}
                >
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
      <StepHalf step={next} rel="next" icon="chevronRight" className="rounded-control" />
    </nav>
  );
}
