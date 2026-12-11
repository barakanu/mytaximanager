import type { Route } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  PERIOD_PRESETS,
  businessDayToDate,
  type BusinessDay,
  type PeriodPreset,
} from "@mtm/domain";
import type { NamespaceKey } from "@mtm/platform/i18n";
import { QUARTER_WEEKS, type Period } from "@/lib/period";
import { Popover } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Notice } from "@/components/ui/page";
import { PopoverMenu } from "@/components/ui/popover-menu";
import { hrefWith } from "@/lib/routes";

/**
 * Choosing what a report answers for.
 *
 * One control, the width of its own words — "Ce mois" — that drops a list of
 * presets and, under them, two date fields. Five presets laid out as chips took
 * two rows of a phone and a third for the exact dates, above every figure the
 * page exists to show; the period is changed a few times a week and read every
 * time, so the reading is what the control is sized for.
 *
 * Links and a GET form rather than client state: the whole thing is
 * navigation, the period lives in the URL where it can be shared, and none of
 * it needs JavaScript to work.
 *
 * A range that could not be applied is said here, under the control that
 * asked for it. `resolvePeriod` falls back to a preset on purpose — a reader
 * wants figures, not an error page — but a fallback nobody mentions leaves
 * them reading last month's numbers as this week's.
 */

const PRESET_LABELS: Record<PeriodPreset, NamespaceKey<"common">> = {
  week: "thisWeek",
  month: "thisMonth",
  lastMonth: "lastMonth",
  quarter: "lastTwelveWeeks",
  all: "sinceStart",
};

export async function PeriodPicker({
  path,
  period,
  today,
  extra,
}: {
  path: Route;
  period: Period;
  today: BusinessDay;
  /**
   * The screen's other search parameters, preserved when the period changes.
   *
   * The period's own keys never belong here. This picker owns that axis: it
   * writes `period` into every preset link, and the custom range renders
   * whatever is carried as hidden inputs *before* its own `from` and `to`
   * fields — so a carried `from` would be submitted ahead of the one typed,
   * and `resolvePeriod` reads the first.
   */
  extra?: Record<string, string | undefined>;
}): Promise<React.ReactElement> {
  const t = await getTranslations("common");
  const format = await getFormatter();

  const carried = Object.entries(extra ?? {}).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );

  const href = (preset: PeriodPreset): Route => hrefWith(path, { ...extra, period: preset });

  const current =
    period.preset === "custom"
      ? format.dateTimeRange(
          businessDayToDate(period.from),
          businessDayToDate(period.to),
          "dayNumeric",
        )
      : t(PRESET_LABELS[period.preset], { weeks: QUARTER_WEEKS });

  return (
    <div className="flex flex-col gap-3">
      <Popover
        icon="calendar"
        summary={current}
        testId="period-menu"
        defaultOpen={period.ignored === true}
      >
        <PopoverMenu
          label={t("period")}
          options={PERIOD_PRESETS.map((preset) => ({
            key: preset,
            href: href(preset),
            label: t(PRESET_LABELS[preset], { weeks: QUARTER_WEEKS }),
            current: period.preset === preset,
          }))}
        />
        <form
          action={path}
          method="get"
          aria-label={t("customRange")}
          className="mt-2 flex flex-col gap-2 px-1 pt-2"
        >
          <p className="text-ink-faint text-xs font-medium">{t("customRange")}</p>
          {carried.map(([key, value]) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}
          <div className="grid grid-cols-2 gap-2">
            <label className="text-ink-faint flex flex-col gap-1 text-xs">
              {t("from")}
              <DateField today={today} name="from" defaultValue={period.from} required />
            </label>
            <label className="text-ink-faint flex flex-col gap-1 text-xs">
              {t("to")}
              <DateField today={today} name="to" defaultValue={period.to} required />
            </label>
          </div>
          <Button variant="secondary" type="submit" block>
            {t("apply")}
          </Button>
        </form>
      </Popover>

      {period.ignored ? (
        <Notice tone="warning" role="status">
          <span data-testid="period-ignored">{t("rangeIgnored")}</span>
        </Notice>
      ) : null}
    </div>
  );
}
