import { getFormatter, getTranslations } from "next-intl/server";
import { calendarBounds, earliestRecordedFact } from "@mtm/services";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { formatDay } from "@/lib/day";
import { ActivityStartForm } from "./activity-start-form";

/**
 * Settings → Exploitation: when the business began.
 *
 * Its own card, beside the terms it is stored with: the row's trail is the
 * one the defaults' history panel shows, so a change of it is read there.
 */
export async function ActivityStartCard() {
  const [t, format, { start, today }, earliest] = await Promise.all([
    getTranslations(),
    getFormatter(),
    calendarBounds(),
    earliestRecordedFact(),
  ]);

  return (
    <Card data-testid="activity-start-card">
      <CardHeader title={t("settings.activityStart")} help={t("settings.activityStartHelp")} />
      <CardBody className="flex flex-col gap-3 pt-3">
        <p className="text-ink-faint text-sm" data-testid="activity-start-latest">
          {earliest
            ? t("settings.activityStartLatest", { date: formatDay(format, earliest, "dayLong") })
            : t("settings.activityStartNoFact")}
        </p>
        <ActivityStartForm activityStartsOn={start} latest={earliest ?? today} today={today} />
      </CardBody>
    </Card>
  );
}
