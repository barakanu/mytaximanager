import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { WeekDay } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { joinParts } from "@/components/domain/row-parts";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/day";
import { reportFormatter } from "@/lib/report-format";
import { dayHref, revenueHref } from "@/lib/routes";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * One cell of the week's grid: what one motorcycle's day says.
 *
 * Drawn the same way in the desk's table and on the phone's card; only the
 * alignment differs. Every cell that says something is a link a finger can
 * hit: a figure opens the day's record, a dash opens the entry screen on that
 * day for whoever records. One component per state, as the services name
 * them (`WeekDayState`).
 */

type Layout = "table" | "card";

interface CellProps {
  readonly entry: WeekDay;
  readonly layout: Layout;
}

/**
 * A column either way: the figure, and under it the reason when there is
 * one. Right-aligned in the table so the digits line up, centred on a card.
 */
function box(layout: Layout): string {
  return cn(
    "rounded-control flex min-h-11 w-full flex-col justify-center px-1 text-sm font-medium tabular-nums",
    layout === "table" ? "items-end text-right" : "items-center text-center",
  );
}

function link(layout: Layout): string {
  return cn(
    box(layout),
    "hover:bg-fill focus-visible:ring-accent-strong outline-none focus-visible:ring-2",
  );
}

// 12 px, as every label in the application: the reason under a figure was
// the one line on the screen drawn smaller, and the first lost in the sun.
const REASON_LINE = "text-ink-faint block max-w-full truncate text-xs leading-tight font-normal";

/**
 * A recorded cell opens its record; the services name one for every such
 * cell, and the day's screen is where one without it would be put right.
 */
function recordHref(entry: WeekDay) {
  return entry.revenueId ? revenueHref(entry.revenueId) : dayHref(entry.day);
}

export function WeekCell({ entry, layout, canWrite }: CellProps & { canWrite: boolean }) {
  switch (entry.state) {
    case "RECORDED":
      return <RecordedCell entry={entry} layout={layout} />;
    case "NONE":
      return <NoneCell entry={entry} layout={layout} />;
    case "MISSING":
      return <MissingCell entry={entry} layout={layout} canWrite={canWrite} />;
    case "STOOD_DOWN":
      return <StoodDownCell entry={entry} layout={layout} />;
    case "NO_DRIVER":
      return <NoDriverCell layout={layout} />;
    case "AHEAD":
      return <AheadCell layout={layout} />;
    case "NOT_IN_SERVICE":
      return <NotInServiceCell layout={layout} />;
  }
}

/** Takings recorded: the digits, and the reason when the day fell short. */
function RecordedCell({ entry, layout }: CellProps) {
  const t = useTranslations();
  const { currency } = useFleetTerms();
  const money = reportFormatter({ locale: useLocale(), currency, format: useFormatter(), t });
  return (
    <Link
      href={recordHref(entry)}
      className={cn(link(layout), layout === "card" && entry.reason ? "text-warning" : "text-ink")}
      title={joinParts(t("common.separator"), [
        money.exact(entry.amount),
        entry.maintenanceShare > 0
          ? t("today.setAside", { amount: money.exact(entry.maintenanceShare) })
          : t("today.stayedInCash"),
        entry.reason ? enumLabel(t, "shortfallReason", entry.reason) : null,
      ])}
    >
      {/* The digits alone: the grid names its currency once, under its
          title. Compact in the phone's grid, where six columns share its
          width; exact on a desk, the share set aside under them too. */}
      <span className={cn("block", layout === "card" && "leading-tight")}>
        <Money amount={entry.amount} bare compact={layout === "card"} />
      </span>
      {layout === "card" ? (
        // In the phone's grid a short day is the figure in the alert's ink;
        // why, and where the money went, are the cell's title and its record.
        entry.reason ? (
          <span className="sr-only">{enumLabel(t, "shortfallReason", entry.reason)}</span>
        ) : null
      ) : (
        <>
          {entry.amount > 0 ? (
            <span
              className={REASON_LINE}
              data-testid={entry.maintenanceShare > 0 ? "week-set-aside" : "week-stayed-in-cash"}
            >
              {entry.maintenanceShare > 0
                ? t("week.setAsideShort", { amount: money.figure(entry.maintenanceShare) })
                : t("week.stayedInCashShort")}
            </span>
          ) : null}
          {entry.reason ? (
            <span className={REASON_LINE}>
              {enumLabel(t, "shortfallReasonShort", entry.reason)}
            </span>
          ) : null}
        </>
      )}
    </Link>
  );
}

/** A day recorded with nothing in: an answer ("rain"), and it says which. */
function NoneCell({ entry, layout }: CellProps) {
  const t = useTranslations();
  return (
    <Link
      href={recordHref(entry)}
      className={cn(link(layout), "text-ink-muted")}
      title={entry.reason ? enumLabel(t, "shortfallReason", entry.reason) : t("revenueType.NONE")}
    >
      <span className="block max-w-full truncate text-xs leading-tight">
        {entry.reason ? enumLabel(t, "shortfallReasonShort", entry.reason) : t("revenueType.NONE")}
      </span>
    </Link>
  );
}

/**
 * A day nobody has entered: a question, never a day that brought nothing in.
 *
 * A dash in the warning colour, for a finger to hit: the manager lands on the
 * day's entry screen, the partner reads what it means.
 */
function MissingCell({ entry, layout, canWrite }: CellProps & { canWrite: boolean }) {
  const t = useTranslations();
  const format = useFormatter();
  return canWrite ? (
    <Link
      href={dayHref(entry.day)}
      className={cn(link(layout), "text-warning")}
      aria-label={t("week.recordDay", {
        date: formatDay(format, entry.day, "dayLongNoYear"),
      })}
      data-testid="week-missing"
    >
      <span aria-hidden>{t("common.noValue")}</span>
    </Link>
  ) : (
    <span className={cn(box(layout), "text-warning")} data-testid="week-missing">
      <span aria-hidden>{t("common.noValue")}</span>
      <span className="sr-only">{t("common.notRecorded")}</span>
    </span>
  );
}

/**
 * A day the motorcycle was declared off the road: not a gap and not a loss,
 * a decision, said in its reason's short word on the muted ground of a day
 * nothing was owed.
 */
function StoodDownCell({ entry, layout }: CellProps) {
  const t = useTranslations();
  const reason = entry.standDown ? enumLabel(t, "standDownReason", entry.standDown) : null;
  return (
    <span
      className={cn(box(layout), "bg-fill text-ink-faint")}
      title={joinParts(t("common.separator"), [t("week.standingDown"), reason])}
      data-testid="week-stood-down"
    >
      <span className="block max-w-full truncate text-xs leading-tight font-normal">
        {reason ?? t("week.standingDown")}
      </span>
    </span>
  );
}

/**
 * A day nobody was on duty: a loss nobody had to type, in the warning ink of
 * a day that fell short, with nothing to enter.
 */
function NoDriverCell({ layout }: { layout: Layout }) {
  const t = useTranslations();
  return (
    <span
      className={cn(box(layout), "text-warning")}
      title={t("week.noDriverDay")}
      data-testid="week-no-driver"
    >
      <span className="block max-w-full truncate text-xs leading-tight font-normal">
        {enumLabel(t, "shortfallReasonShort", "NO_DRIVER")}
      </span>
    </span>
  );
}

/** A due day of the week under way that has not come yet. */
function AheadCell({ layout }: { layout: Layout }) {
  const t = useTranslations("week");
  return (
    <span className={cn(box(layout), "text-line-strong")}>
      {/* A dot, drawn: the day has not come, and there is nothing to read. It
          is a mark, not text, so it takes the boundary ink (3:1) rather than a
          faded text ink that no floor measures. */}
      <span aria-hidden className="size-1 rounded-full bg-current" />
      <span className="sr-only">{t("ahead")}</span>
    </span>
  );
}

/** A day the motorcycle was not expected on the road. */
function NotInServiceCell({ layout }: { layout: Layout }) {
  const t = useTranslations("week");
  return (
    <span className={cn(box(layout), "bg-fill")}>
      <span className="sr-only">{t("notInService")}</span>
    </span>
  );
}
