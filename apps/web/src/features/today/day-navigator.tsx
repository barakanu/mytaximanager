import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { Button, ButtonLink } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Popover } from "@/components/ui/popover";

/**
 * Leaving the week on screen: the way back to today from any other day, and a
 * calendar that drops a date field. The step to the day before and after is
 * the strip's (`WeekStrip`), whose ends are the two arrows.
 *
 * A day is missed for ordinary reasons — a flat battery, a funeral, a week
 * away — and the entry screen has to reach it, or the takings are simply lost
 * to the record. The calendar stops at the fleet's today and at the
 * activity's first day: nothing that has not happened can be recorded, and
 * nothing before the business began.
 *
 * Rendered on the server and navigated with links and a plain GET form, so it
 * still works on a device where the client bundle has not arrived. Drawn in
 * the title's row, beside the copy of the day.
 */
export async function DayNavigator({
  day,
  today,
}: {
  day: BusinessDay;
  today: BusinessDay;
}): Promise<React.ReactElement> {
  const t = await getTranslations("today");
  const common = await getTranslations("common");

  return (
    <>
      {/* From any other day, the way back to today. */}
      {day === today ? null : (
        <ButtonLink href="/today" variant="secondary" icon="today" data-testid="day-today">
          {common("today")}
        </ButtonLink>
      )}

      {/* A GET form rather than a controlled input: no client bundle needed,
          and the chosen day ends up in the URL where it can be shared. The
          label folds to the glyph on a phone; the control keeps its name. */}
      <Popover
        icon="calendar"
        summary={<span className="sr-only sm:not-sr-only">{t("goToDay")}</span>}
        testId="go-to-day"
        align="end"
      >
        <form action="/today" method="get" className="flex flex-col gap-2 p-1">
          <label className="text-ink-faint flex flex-col gap-1 text-xs">
            {t("goToDay")}
            <DateField today={today} name="day" defaultValue={day} required />
          </label>
          <Button variant="secondary" type="submit" block>
            {t("goToDayAction")}
          </Button>
        </form>
      </Popover>
    </>
  );
}
