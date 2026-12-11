import { useFormatter, useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { Money } from "@/components/domain/money";
import { Icon } from "@/components/ui/icon";
import { Meter } from "@/components/ui/meter";
import { cn } from "@/lib/cn";
import { formatDay, sameYear } from "@/lib/day";

/**
 * How far through the day the record is.
 *
 * The sum of the cards above it, drawn the way a `Stat` with `emphasis` is;
 * the target and how many motorcycles are still owed are one small line under
 * the bar. The cards come first: this is what they add up to.
 * Not the `Stat` component itself, because this section takes focus once the
 * last card is recorded, and carries a bar no tile has.
 *
 * The bar counts motorcycles, like the line beneath it and like what it
 * announces: a bar drawn in money under a sentence counted in motorcycles
 * says two different things at once.
 *
 * On a day other than today the label over the figure names that day. The
 * title at the top of the page names it too, but the title is two screens up
 * once the cards are being tapped, and a total recorded under the wrong date
 * is the mistake this screen exists to prevent.
 */
export function DaySummary({
  ref,
  day,
  today,
  isToday,
  collected,
  target,
  remaining,
  total,
}: {
  ref: React.Ref<HTMLElement>;
  day: BusinessDay;
  today: BusinessDay;
  isToday: boolean;
  collected: number;
  target: number;
  remaining: number;
  total: number;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const done = total - remaining;
  const complete = remaining === 0 && total > 0;
  // The year is noise on a day of this year and essential on one from
  // another, the same rule the page's title follows.
  const label = isToday
    ? t("today.dayTotal")
    : t("today.recordingFor", {
        date: formatDay(format, day, sameYear(day, today) ? "dayFullNoYear" : "dayFull"),
      });

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={label}
      data-testid="day-summary"
      // The day's total: the label, and the figure at the largest size — the
      // shape of a `Stat` with `emphasis`, drawn here because this section
      // takes focus and carries a bar no tile has.
      className="flex flex-col outline-none"
    >
      <p className="text-ink-muted text-sm" data-testid="day-summary-label">
        {label}
      </p>
      <p className="figure text-ink mt-1 text-2xl [overflow-wrap:anywhere]">
        <Money amount={collected} />
      </p>

      {total === 0 ? (
        // A day the week makes nothing due on — the drivers' day, a rest day,
        // a fleet all at the garage: an empty bar against a target of nothing
        // and "0 motorcycles left" said nothing true about it.
        <p className="text-ink-muted mt-2 text-sm" data-testid="day-nothing-owed">
          {t("today.dayNotOwed")}
        </p>
      ) : (
        <DayProgress
          done={done}
          total={total}
          target={target}
          remaining={remaining}
          complete={complete}
        />
      )}
    </section>
  );
}

/** The bar counted in motorcycles, and the target and what is still owed under it. */
function DayProgress({
  done,
  total,
  target,
  remaining,
  complete,
}: {
  done: number;
  total: number;
  target: number;
  remaining: number;
  complete: boolean;
}) {
  const t = useTranslations();
  return (
    <>
      <Meter
        value={done}
        max={total}
        label={t("today.recordedCount", { done, total })}
        tone={complete ? "positive" : "ink"}
        className="mt-4"
        testId="day-progress"
      />

      {/* Opposite each other on a phone, where the two halves have no
          separator between them and, side by side, read as one sentence. */}
      <p className="text-ink-faint mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs sm:justify-start sm:gap-x-2">
        <span className="tabular-nums">
          {t("common.labelled", { label: t("today.ofDayTarget") })} <Money amount={target} />
        </span>
        {/* The separator only from `sm` up, where the two halves sit side by
            side at the left: on a phone they stand apart or wrap, and a dot
            left dangling at a line's end said nothing. */}
        <span aria-hidden className="hidden sm:inline">
          {t("common.separator")}
        </span>
        <span
          className={cn(
            "inline-flex items-center gap-1",
            complete ? "text-positive" : "text-ink-muted",
          )}
        >
          {complete ? <Icon name="check" size="1.1em" /> : null}
          {complete ? t("today.allRecorded") : t("today.remaining", { count: remaining })}
        </span>
      </p>
    </>
  );
}
